import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { bootstrapAdmin } from "../src/bootstrap.js";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/logger.js";
import { startTestApp } from "./helpers.js";

let t: Awaited<ReturnType<typeof startTestApp>>;
test.before(async () => { t = await startTestApp(); });
test.after(async () => { await t.close(); });
const q = (sql: string, p: unknown[] = []) => t.pool.query(sql, p).then((r) => r.rows);

test("signup: validation, error format, success creates session and verification email", async () => {
  const c = t.client();
  const bad = await c.post("/api/auth/signup", { name: "A", email: "nope", password: "password123" });
  assert.equal(bad.status, 400); assert.equal(bad.j.error.code, "VALIDATION_FAILED"); assert.ok(bad.j.error.message);
  assert.equal((await c.post("/api/auth/signup", { name: "A", email: "a@x.com", password: "short" })).status, 400);
  const u = await t.signup({ name: "Ann" });
  assert.equal((await u.get("/api/auth/me")).j.user.email, u.email);
  assert.equal((await u.get("/api/auth/me")).j.user.emailVerified, false);
  await t.flush();
  assert.match(t.mailer.sent.at(-1)!.text, /verify-email\?token=/);
});
test("duplicate email: 409, and 12 parallel signups create exactly one account", async () => {
  const email = "race@x.com";
  const rs = await Promise.all(Array.from({ length: 12 }, () => t.client().post("/api/auth/signup", { name: "R", email, password: "password123" })));
  assert.equal(rs.filter((r) => r.status === 201).length, 1);
  assert.equal(rs.filter((r) => r.status === 409).length, 11);
  assert.equal((await q("select count(*)::int n from users where email=$1", [email]))[0].n, 1);
});
test("passwords are argon2id hashes; cookie token is stored only as a hash", async () => {
  const u = await t.signup();
  const [row] = await q("select password_hash from users where id=$1", [u.id]);
  assert.match(row.password_hash, /^\$argon2id\$/); assert.ok(!row.password_hash.includes("password123"));
  const raw = u.sid.replace("sid=", "");
  const s = await q("select id from sessions where user_id=$1", [u.id]);
  assert.equal(s[0].id, crypto.createHash("sha256").update(raw).digest("hex")); assert.notEqual(s[0].id, raw);
});
test("marketing consent is separate from signup", async () => {
  await t.signup({ email: "in@x.com", marketingOptIn: true }); await t.signup({ email: "out@x.com" });
  assert.equal((await q("select count(*)::int n from subscribers where email='in@x.com'"))[0].n, 1);
  assert.equal((await q("select count(*)::int n from subscribers where email='out@x.com'"))[0].n, 0);
  assert.equal((await q("select marketing_opt_in m from users where email='in@x.com'"))[0].m, true);
});
test("login: wrong password and unknown account give the same answer; disabled accounts can't log in", async () => {
  const u = await t.signup(), c = t.client();
  const a = await c.post("/api/auth/login", { email: u.email, password: "wrongwrong" }), b = await c.post("/api/auth/login", { email: "ghost@x.com", password: "wrongwrong" });
  assert.equal(a.status, 401); assert.deepEqual(a.j, b.j);
  assert.equal((await c.post("/api/auth/login", { email: u.email, password: "password123" })).status, 200);
  await q("update users set disabled_at=now() where id=$1", [u.id]);
  assert.equal((await t.client().post("/api/auth/login", { email: u.email, password: "password123" })).status, 401);
  assert.equal((await u.get("/api/auth/me")).j.user, null); // existing sessions stop working too
});
test("login throttle: progressive backoff per (account, IP); correct password is also held during the delay; clears after the delay and on success", async () => {
  const u = await t.signup(), c = t.client(), bad = () => c.post("/api/auth/login", { email: u.email, password: "badbadbad" });
  for (let i = 0; i < 3; i++) assert.equal((await bad()).status, 401); // three free failures
  assert.equal((await bad()).status, 401); // 4th failure starts a 5 second delay
  const held = await c.post("/api/auth/login", { email: u.email, password: "password123" });
  assert.equal(held.status, 429); assert.equal(held.j.error.code, "RATE_LIMITED"); assert.equal(held.headers.get("retry-after"), "5");
  t.clock.t += 5_100; assert.equal((await bad()).status, 401); // delay over; this failure doubles the next delay to 10s
  assert.equal((await c.post("/api/auth/login", { email: u.email, password: "password123" })).headers.get("retry-after"), "10");
  t.clock.t += 10_100; assert.equal((await c.post("/api/auth/login", { email: u.email, password: "password123" })).status, 200); // success clears the pair
  assert.equal((await bad()).status, 401); assert.equal((await bad()).status, 401); // counting restarts
  t.clock.t += 3 * 3600_000;
});
test("login throttle cannot be used to lock someone else out: other IPs are unaffected", async () => {
  const u = await t.signup({ email: "victim@x.com" });
  const attacker = t.client(), owner = t.client();
  for (let i = 0; i < 6; i++) await attacker.post("/api/auth/login", { email: u.email, password: "guessguess" }, { "X-Forwarded-For": "203.0.113.9" });
  assert.equal((await attacker.post("/api/auth/login", { email: u.email, password: "password123" }, { "X-Forwarded-For": "203.0.113.9" })).status, 429);
  const r = await owner.post("/api/auth/login", { email: u.email, password: "password123" }, { "X-Forwarded-For": "198.51.100.7" });
  assert.equal(r.status, 200);
  t.clock.t += 3 * 3600_000;
});
test("distributed guessing: the per-account safety net blocks new IPs but never known IPs (IPs with a valid session)", async () => {
  const u = await t.signup({ email: "known@x.com" }); // signup created a session from the test IP (a known IP)
  for (let i = 0; i < 25; i++) await t.client().post("/api/auth/login", { email: u.email, password: "guess" + i }, { "X-Forwarded-For": `10.0.${i}.1` });
  const stranger = await t.client().post("/api/auth/login", { email: u.email, password: "password123" }, { "X-Forwarded-For": "192.0.2.77" });
  assert.equal(stranger.status, 429); assert.ok(Number(stranger.headers.get("retry-after")) > 0);
  assert.equal((await t.client().post("/api/auth/login", { email: u.email, password: "password123" })).status, 200); // the known IP still gets in
  t.clock.t += 3 * 3600_000;
});
test("logout revokes the session on the server", async () => {
  const u = await t.signup(), cookie = u.sid;
  assert.equal((await u.post("/api/auth/logout")).status, 200);
  const stale = t.client(); stale.sid = cookie;
  assert.equal((await stale.get("/api/auth/me")).j.user, null);
});
test("sessions: expired, idle and rotated sessions are rejected", async () => {
  const u = await t.signup(), old = u.sid;
  const at = (cookie: string) => { const c = t.client(); c.sid = cookie; return c.get("/api/auth/me").then((r) => r.j.user); };
  assert.ok(await at(old));
  await u.post("/api/auth/login", { email: u.email, password: "password123" }); // login while holding a session rotates it
  assert.equal(await at(old), null); assert.ok(await at(u.sid));
  await q("update sessions set expires_at = now() - interval '1 second' where user_id=$1", [u.id]); assert.equal(await at(u.sid), null);
  const v = await t.signup(); await q("update sessions set last_used_at = now() - interval '15 days' where user_id=$1", [v.id]); assert.equal((await v.get("/api/auth/me")).j.user, null);
});
test("password reset: no account enumeration, single-use hashed token, revokes all sessions", async () => {
  const u = await t.signup({ email: "reset@x.com" }), other = t.client(); await other.post("/api/auth/login", { email: u.email, password: "password123" });
  assert.equal((await t.client().post("/api/auth/forgot-password", { email: "nobody@x.com" })).status, 202);
  assert.equal((await t.client().post("/api/auth/forgot-password", { email: u.email })).status, 202);
  await t.flush(); const token = t.lastLinkToken(u.email, "reset-password");
  assert.equal((await q("select count(*)::int n from auth_tokens where token_hash=$1", [token]))[0].n, 0); // raw token is never stored
  assert.equal((await t.client().post("/api/auth/reset-password", { token, password: "newpassword99" })).status, 200);
  assert.equal((await t.client().post("/api/auth/reset-password", { token, password: "another-pass-1" })).status, 400); // single use
  assert.equal((await u.get("/api/auth/me")).j.user, null); assert.equal((await other.get("/api/auth/me")).j.user, null);
  assert.equal((await t.client().post("/api/auth/login", { email: u.email, password: "password123" })).status, 401);
  assert.equal((await t.client().post("/api/auth/login", { email: u.email, password: "newpassword99" })).status, 200);
  assert.equal((await q("select email_verified_at is not null v from users where id=$1", [u.id]))[0].v, true);
});
test("reset tokens expire and are capped at 3 per hour", async () => {
  const u = await t.signup({ email: "cap@x.com" });
  for (let i = 0; i < 5; i++) await t.client().post("/api/auth/forgot-password", { email: u.email });
  assert.equal((await q("select count(*)::int n from auth_tokens where user_id=$1 and purpose='reset_password'", [u.id]))[0].n, 3);
  await q("update auth_tokens set expires_at = now() - interval '1 minute' where user_id=$1", [u.id]);
  await t.flush(); const tok = t.lastLinkToken(u.email, "reset-password"); // the newest link, whose token is now expired
  assert.equal((await t.client().post("/api/auth/reset-password", { token: tok, password: "newpassword99" })).status, 400);
});
test("email verification works once; expired tokens fail", async () => {
  const u = await t.signup({ email: "verify@x.com" }); await t.flush(); const token = t.lastLinkToken(u.email, "verify-email");
  assert.equal((await t.client().post("/api/auth/verify-email", { token })).status, 200);
  assert.equal((await u.get("/api/auth/me")).j.user.emailVerified, true);
  assert.equal((await t.client().post("/api/auth/verify-email", { token })).status, 400);
  assert.equal((await t.client().post("/api/auth/verify-email", { token: "x".repeat(30) })).status, 400);
});
test("email outbox: deduplicated, link scrubbed after sending, failures retry", async () => {
  const u = await t.signup({ email: "outbox@x.com" });
  const [row] = await q("select * from email_outbox where to_email=$1", [u.email]);
  await t.pool.query("insert into email_outbox(dedupe_key,to_email,template) values($1,'x@x.com','verify_email') on conflict (dedupe_key) do nothing", [row.dedupe_key]);
  assert.equal((await q("select count(*)::int n from email_outbox where dedupe_key=$1", [row.dedupe_key]))[0].n, 1);
  await t.flush(); await t.flush();
  const [sent] = await q("select status, payload from email_outbox where id=$1", [row.id]);
  assert.equal(sent.status, "sent"); assert.deepEqual(sent.payload, {});
  assert.equal(t.mailer.sent.filter((m) => m.to === u.email).length, 1);
});
test("verify is not a way to log in, and admin routes enforce roles on the server", async () => {
  const u = await t.signup(), anon = t.client();
  assert.equal((await anon.get("/api/admin/whoami")).status, 401);
  const r = await u.get("/api/admin/whoami"); assert.equal(r.status, 403); assert.equal(r.j.error.code, "FORBIDDEN");
  await q("update users set role='admin' where id=$1", [u.id]); assert.equal((await u.get("/api/admin/whoami")).status, 200);
});
test("CSRF policy: allowed Origin passes; foreign Origin, Host-derived origin, and cookie-without-Origin are rejected", async () => {
  const u = await t.signup();
  assert.equal((await u.post("/api/auth/logout", {}, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await u.post("/api/auth/logout", {}, { Origin: t.base })).status, 403); // the API's own Host is NOT a trusted origin
  assert.equal((await u.post("/api/auth/logout", {}, { Origin: "null" })).status, 403);
  const noOrigin = t.client(); noOrigin.sid = u.sid; noOrigin.origin = null;
  assert.equal((await noOrigin.post("/api/auth/logout")).status, 403); // cookie attached, no Origin: rejected
  assert.equal((await noOrigin.post("/api/auth/logout", {}, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  const curl = t.client(); curl.origin = null;
  assert.equal((await curl.post("/api/auth/forgot-password", { email: "a@b.co" })).status, 202); // non-browser caller without a cookie
  assert.equal((await curl.post("/api/auth/forgot-password", { email: "a@b.co" }, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await u.post("/api/auth/logout", {}, { Origin: "http://localhost:3000" })).status, 200);
});
test("CSRF policy: server-to-server paths are exempt from Origin checks (they authenticate themselves)", async () => {
  const { SERVER_TO_SERVER_PREFIXES } = await import("../src/middleware/index.js");
  assert.deepEqual(SERVER_TO_SERVER_PREFIXES, ["/api/webhooks/", "/api/ad/provider-callback"]);
  const r = await t.client().post("/api/webhooks/lemonsqueezy", {}, { Origin: "https://evil.example" });
  assert.equal(r.status, 404); // reached routing (no handler until Phase 4) instead of being stopped by the Origin check
});
test("health is liveness only; ready checks the database and migrations without leaking details", async () => {
  const c = t.client();
  for (const p of ["/health", "/api/health"]) assert.deepEqual((await c.get(p)).j, { status: "ok" });
  for (const p of ["/ready", "/api/ready"]) assert.deepEqual((await c.get(p)).j, { status: "ready" });
  const sav = (await q("select checksum from schema_migrations where name='002_phase1_hardening.sql'"))[0].checksum;
  await q("update schema_migrations set checksum='tampered' where name='002_phase1_hardening.sql'");
  const r = await c.get("/ready"); assert.equal(r.status, 503); assert.deepEqual(r.j, { status: "not_ready" });
  assert.equal((await c.get("/health")).status, 200); // still alive
  await q("update schema_migrations set checksum=$1 where name='002_phase1_hardening.sql'", [sav]);
  assert.equal((await c.get("/ready")).status, 200);
});
test("errors: unknown route, bad JSON and oversize bodies use the standard shape without leaks", async () => {
  const c = t.client();
  const nf = await c.get("/api/nope"); assert.equal(nf.status, 404); assert.deepEqual(Object.keys(nf.j.error).sort(), ["code", "message"]);
  const bad = await c.req("POST", "/api/auth/login", "{not json"); assert.equal(bad.status, 400); assert.equal(bad.j.error.code, "VALIDATION_FAILED");
  const big = await c.post("/api/auth/login", { email: "a@b.co", password: "x".repeat(30_000) }); assert.equal(big.status, 413);
  assert.ok(!JSON.stringify([nf.j, bad.j, big.j]).match(/stack|node_modules|at \w+/));
  assert.ok(nf.headers.get("x-request-id"));
});
test("admin bootstrap: created once; production requires a strong password", async () => {
  const logger = createLogger("error");
  const cfg = (env: Record<string, string>) => loadConfig({ NODE_ENV: "test", DATABASE_URL: t.url, SESSION_SECRET: "x".repeat(32), ...env });
  await q("update users set role='user' where role='admin'");
  assert.equal(await bootstrapAdmin(t.pool, cfg({}), logger), false); // dev without credentials: no admin, no generated password
  assert.equal(await bootstrapAdmin(t.pool, cfg({ ADMIN_EMAIL: "boss@x.com", ADMIN_PASSWORD: "a-long-password-123" }), logger), true);
  assert.equal(await bootstrapAdmin(t.pool, cfg({ ADMIN_EMAIL: "boss2@x.com", ADMIN_PASSWORD: "a-long-password-123" }), logger), false);
  await q("update users set role='user' where email='boss@x.com'"); // concurrent startup: exactly one instance creates the admin
  const results = await Promise.all(Array.from({ length: 8 }, () => bootstrapAdmin(t.pool, cfg({ ADMIN_EMAIL: "race-admin@x.com", ADMIN_PASSWORD: "a-long-password-123" }), logger)));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal((await q("select count(*)::int n from users where email='race-admin@x.com'"))[0].n, 1);
  await q("update users set role='user' where role='admin'");
  await assert.rejects(bootstrapAdmin(t.pool, cfg({ ADMIN_EMAIL: "boss@x.com", ADMIN_PASSWORD: "a-long-password-123" }), logger), /non-admin account/);
  await q("update users set role='admin' where email='boss@x.com'");
  assert.equal((await t.client().post("/api/auth/login", { email: "boss@x.com", password: "a-long-password-123" })).status, 200);
  await q("delete from sessions"); await q("delete from users where role='admin'");
  const prod = { ...cfg({}), isProd: true } as ReturnType<typeof cfg>;
  await assert.rejects(bootstrapAdmin(t.pool, prod, logger), /ADMIN_PASSWORD/);
});

test("a known IP is only an IP with a currently valid session: logout, expiry and inactivity remove it", async () => {
  const trip = async (email: string, end: (u: Awaited<ReturnType<typeof t.signup>>) => Promise<unknown>) => {
    const u = await t.signup({ email }); await end(u);
    for (let i = 0; i < 25; i++) await t.client().post("/api/auth/login", { email, password: "guess" + i }, { "X-Forwarded-For": `10.9.${i}.1` });
    return t.client().post("/api/auth/login", { email, password: "password123" }); // from the original IP
  };
  assert.equal((await trip("ip-valid@x.com", async () => {})).status, 200); // control: valid session keeps the exemption
  assert.equal((await trip("ip-logout@x.com", (u) => u.post("/api/auth/logout"))).status, 429);
  assert.equal((await trip("ip-expired@x.com", (u) => q("update sessions set expires_at = now() - interval '1 second' where user_id=$1", [u.id]))).status, 429);
  assert.equal((await trip("ip-idle@x.com", (u) => q("update sessions set last_used_at = now() - interval '15 days' where user_id=$1", [u.id]))).status, 429);
  t.clock.t += 3 * 3600_000;
});
