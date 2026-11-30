import type { Db } from "../db.js";
import type { Config } from "../config.js";
import type { PublicUser } from "@latchkey/shared";
import { newToken, sha256 } from "./tokens.js";

export const COOKIE = "sid";
export const toPublicUser = (r: any): PublicUser => ({ id: r.id, name: r.name, email: r.email, role: r.role, emailVerified: !!r.email_verified_at, marketingOptIn: r.marketing_opt_in });

/** Only the SHA-256 of the cookie token is stored, so a database leak can't be replayed as sessions. */
export async function createSession(db: Db, cfg: Config, userId: string, meta: { ua?: string; ipHash?: string }) {
  const token = newToken();
  await db.query("insert into sessions(id, user_id, expires_at, user_agent, ip_hash) values($1,$2, now() + make_interval(days => $3), $4, $5)",
    [sha256(token), userId, cfg.sessionTtlDays, meta.ua?.slice(0, 200) ?? null, meta.ipHash ?? null]);
  return token;
}
export async function loadSession(db: Db, cfg: Config, token: string) {
  const r = await db.query(`select u.* from sessions s join users u on u.id = s.user_id
    where s.id = $1 and s.revoked_at is null and s.expires_at > now() and s.last_used_at > now() - make_interval(days => $2) and u.disabled_at is null`,
    [sha256(token), cfg.sessionIdleDays]);
  if (!r.rows[0]) return null;
  await db.query("update sessions set last_used_at = now() where id = $1 and last_used_at < now() - interval '5 minutes'", [sha256(token)]);
  return toPublicUser(r.rows[0]);
}
export const revokeSession = (db: Db, token: string) => db.query("update sessions set revoked_at = now() where id = $1 and revoked_at is null", [sha256(token)]);
export const revokeAllSessions = (db: Db, userId: string) => db.query("update sessions set revoked_at = now() where user_id = $1 and revoked_at is null", [userId]);

export function cookieHeader(cfg: Config, token: string | null) {
  const base = `${COOKIE}=${token ?? ""}; HttpOnly; SameSite=Lax; Path=/${cfg.isProd ? "; Secure" : ""}`;
  return token ? `${base}; Max-Age=${cfg.sessionTtlDays * 86400}` : `${base}; Max-Age=0`;
}
export function readCookie(header: string | undefined, name: string) {
  for (const part of (header ?? "").split(";")) { const [k, ...v] = part.trim().split("="); if (k === name) return decodeURIComponent(v.join("=")); }
  return undefined;
}
