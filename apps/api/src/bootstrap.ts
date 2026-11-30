import type pg from "pg";
import type { Config } from "./config.js";
import type { Logger } from "./logger.js";
import { hashPassword } from "./auth/password.js";
import { withTx } from "./db.js";

const BOOTSTRAP_LOCK = 727275;
/**
 * Creates the first admin exactly once, even if several instances start at the same moment (transaction-scoped advisory
 * lock, existence re-checked under the lock). Never generates credentials. Production fails fast when they are missing.
 */
export async function bootstrapAdmin(pool: pg.Pool, cfg: Config, logger: Logger): Promise<boolean> {
  const created = await withTx(pool, async (c) => {
    await c.query("select pg_advisory_xact_lock($1)", [BOOTSTRAP_LOCK]);
    if ((await c.query("select 1 from users where role='admin' limit 1")).rowCount) return false;
    if (!cfg.adminEmail || !cfg.adminPassword || cfg.adminPassword.length < 12) {
      if (cfg.isProd) throw new Error("No admin exists. Set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters) to create the first admin.");
      logger.warn("no admin account: set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters) to create one");
      return false;
    }
    const r = await c.query("insert into users(name, email, password_hash, role, email_verified_at) values('Admin',$1,$2,'admin', now()) on conflict (email) do nothing returning id", [cfg.adminEmail, await hashPassword(cfg.adminPassword)]);
    if (!r.rowCount) throw new Error("ADMIN_EMAIL already belongs to a non-admin account. Use a different email or promote that account manually.");
    return true;
  });
  if (created) logger.info("admin account created", { email: cfg.adminEmail });
  return created;
}
