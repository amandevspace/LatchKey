import { Router } from "express";
import type pg from "pg";
import { forgotPasswordSchema, loginSchema, resetPasswordSchema, signupSchema, verifyEmailSchema } from "@latchkey/shared";
import type { Config } from "../config.js";
import { AppError, asyncHandler } from "../errors.js";
import { isUniqueViolation, withTx } from "../db.js";
import { burnPasswordCheck, hashPassword, verifyPassword } from "../auth/password.js";
import { cookieHeader, createSession, revokeAllSessions, revokeSession, toPublicUser } from "../auth/sessions.js";
import { hmac, newToken, sha256 } from "../auth/tokens.js";
import type { LoginThrottle } from "../auth/throttle.js";
import { enqueueEmail } from "../email/outbox.js";
import { limiter, parse, requireUser } from "../middleware/index.js";

export function authRoutes(cfg: Config, pool: pg.Pool, throttle: LoginThrottle) {
  const r = Router();
  const meta = (req: import("express").Request) => ({ ua: req.get("user-agent"), ipHash: req.ip ? hmac(cfg.sessionSecret, req.ip) : undefined });
  const link = (path: string, token: string) => `${cfg.appUrl}${path}?token=${encodeURIComponent(token)}`;

  async function issueToken(db: pg.PoolClient, userId: string, purpose: "verify_email" | "reset_password", hours: number) {
    const token = newToken();
    const row = await db.query("insert into auth_tokens(user_id, purpose, token_hash, expires_at) values($1,$2,$3, now() + make_interval(hours => $4)) returning id", [userId, purpose, sha256(token), hours]);
    return { token, id: row.rows[0].id as string };
  }

  r.post("/signup", limiter(cfg, 10, 15), asyncHandler(async (req, res) => {
    const b = parse(signupSchema, req.body), pwHash = await hashPassword(b.password);
    let user;
    try {
      user = await withTx(pool, async (c) => {
        const row = (await c.query("insert into users(name, email, password_hash, marketing_opt_in) values($1,$2,$3,$4) returning *", [b.name, b.email, pwHash, b.marketingOptIn])).rows[0];
        const t = await issueToken(c, row.id, "verify_email", 24);
        await enqueueEmail(c, { dedupeKey: `verify:${t.id}`, to: b.email, template: "verify_email", payload: { name: b.name, link: link("/verify-email", t.token) } });
        if (b.marketingOptIn) await c.query("insert into subscribers(email, user_id, source) values($1,$2,'signup_opt_in') on conflict (email) do update set user_id = excluded.user_id, unsubscribed_at = null", [b.email, row.id]);
        return row;
      });
    } catch (e) { if (isUniqueViolation(e)) throw new AppError("CONFLICT", "That email already has an account. Log in instead."); throw e; }
    res.setHeader("Set-Cookie", cookieHeader(cfg, await createSession(pool, cfg, user.id, meta(req))));
    res.status(201).json({ user: toPublicUser(user) });
  }));

  r.post("/login", limiter(cfg, 60, 15), asyncHandler(async (req, res) => {
    const b = parse(loginSchema, req.body), ip = meta(req).ipHash ?? "unknown", gate = throttle.check(b.email, ip);
    if (gate.blocked) {
      // A "known IP" is an IP with a session for this account that is still valid (not revoked, not expired, used within the idle window).
      // Logging out, expiry or inactivity removes it; there is no permanent trusted-IP list.
      const known = gate.blocked === "email" && ip !== "unknown" && !!(await pool.query(
        `select 1 from sessions s join users u on u.id = s.user_id where u.email = $1 and s.ip_hash = $2
           and s.revoked_at is null and s.expires_at > now() and s.last_used_at > now() - make_interval(days => $3) limit 1`, [b.email, ip, cfg.sessionIdleDays])).rowCount;
      if (!known) { res.setHeader("Retry-After", String(gate.retryAfterSec)); throw new AppError("RATE_LIMITED", `Too many failed attempts. Try again in ${gate.retryAfterSec} seconds.`); }
    }
    const u = (await pool.query("select * from users where email = $1", [b.email])).rows[0];
    const ok = u && !u.disabled_at ? await verifyPassword(u.password_hash, b.password) : (await burnPasswordCheck(b.password), false);
    if (!ok) { throttle.recordFailure(b.email, ip); throw new AppError("UNAUTHENTICATED", "Email or password is incorrect."); }
    throttle.recordSuccess(b.email, ip);
    if (req.sessionToken) await revokeSession(pool, req.sessionToken); // rotate: the previous session never survives a login
    res.setHeader("Set-Cookie", cookieHeader(cfg, await createSession(pool, cfg, u.id, meta(req))));
    res.json({ user: toPublicUser(u) });
  }));

  r.post("/logout", asyncHandler(async (req, res) => {
    if (req.sessionToken) await revokeSession(pool, req.sessionToken);
    res.setHeader("Set-Cookie", cookieHeader(cfg, null));
    res.json({ ok: true });
  }));

  r.get("/me", (req, res) => res.json({ user: req.user ?? null }));

  // Always 202, whether or not the account exists, so the endpoint can't be used to find accounts.
  r.post("/forgot-password", limiter(cfg, 5, 60), asyncHandler(async (req, res) => {
    const { email } = parse(forgotPasswordSchema, req.body);
    const u = (await pool.query("select id, name from users where email = $1 and disabled_at is null", [email])).rows[0];
    if (u) await withTx(pool, async (c) => {
      const recent = (await c.query("select count(*)::int n from auth_tokens where user_id=$1 and purpose='reset_password' and created_at > now() - interval '1 hour'", [u.id])).rows[0].n;
      if (recent >= 3) return;
      await c.query("update auth_tokens set used_at = now() where user_id=$1 and purpose='reset_password' and used_at is null", [u.id]);
      const t = await issueToken(c, u.id, "reset_password", 1);
      await enqueueEmail(c, { dedupeKey: `reset:${t.id}`, to: email, template: "reset_password", payload: { name: u.name, link: link("/reset-password", t.token) } });
    });
    res.status(202).json({ ok: true });
  }));

  r.post("/reset-password", limiter(cfg, 10, 60), asyncHandler(async (req, res) => {
    const b = parse(resetPasswordSchema, req.body), pwHash = await hashPassword(b.password);
    await withTx(pool, async (c) => {
      const t = (await c.query("update auth_tokens set used_at = now() where token_hash=$1 and purpose='reset_password' and used_at is null and expires_at > now() returning user_id", [sha256(b.token)])).rows[0];
      if (!t) throw new AppError("VALIDATION_FAILED", "This reset link is invalid or has expired.");
      await c.query("update users set password_hash=$2, email_verified_at = coalesce(email_verified_at, now()) where id=$1", [t.user_id, pwHash]);
      await revokeAllSessions(c, t.user_id);
    });
    res.json({ ok: true });
  }));

  r.post("/verify-email", limiter(cfg, 20, 60), asyncHandler(async (req, res) => {
    const b = parse(verifyEmailSchema, req.body);
    const t = (await pool.query("update auth_tokens set used_at = now() where token_hash=$1 and purpose='verify_email' and used_at is null and expires_at > now() returning user_id", [sha256(b.token)])).rows[0];
    if (!t) throw new AppError("VALIDATION_FAILED", "This verification link is invalid or has expired.");
    await pool.query("update users set email_verified_at = coalesce(email_verified_at, now()) where id=$1", [t.user_id]);
    res.json({ ok: true });
  }));

  r.post("/resend-verification", requireUser, limiter(cfg, 5, 60), asyncHandler(async (req, res) => {
    if (!req.user!.emailVerified) await withTx(pool, async (c) => {
      const t = await issueToken(c, req.user!.id, "verify_email", 24);
      await enqueueEmail(c, { dedupeKey: `verify:${t.id}`, to: req.user!.email, template: "verify_email", payload: { name: req.user!.name, link: link("/verify-email", t.token) } });
    });
    res.status(202).json({ ok: true });
  }));
  return r;
}
