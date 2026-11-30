import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type pg from "pg";

const LOCK = 727274;
export type MigrationErrorCode = "MIGRATION_CHECKSUM_MISMATCH" | "MIGRATION_MISSING" | "MIGRATION_OUT_OF_ORDER" | "MIGRATION_FAILED";
export class MigrationError extends Error {
  constructor(public code: MigrationErrorCode, message: string) { super(`${code}: ${message}`); }
}
const sum = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const fileNames = (dir: string) => fs.readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
type Q = pg.Pool | pg.PoolClient;

/**
 * Shared integrity check used by every startup path (auto-migrate, migrate CLI, boot check, /ready).
 * Every applied migration must still exist with an identical checksum; nothing is repaired or overwritten.
 * Returns the migrations that have genuinely not been applied.
 */
async function inspect(db: Q, dir: string): Promise<string[]> {
  const exists = (await db.query("select to_regclass('schema_migrations') t")).rows[0].t;
  const applied = new Map<string, string>(exists ? (await db.query("select name, checksum from schema_migrations")).rows.map((r) => [r.name, r.checksum]) : []);
  const files = fileNames(dir);
  for (const [name, checksum] of applied) {
    if (!files.includes(name)) throw new MigrationError("MIGRATION_MISSING", `${name} was applied to this database but its file no longer exists.`);
    if (sum(fs.readFileSync(path.join(dir, name), "utf8")) !== checksum) throw new MigrationError("MIGRATION_CHECKSUM_MISMATCH", `${name} was modified after it was applied. Add a new migration instead of editing an applied one.`);
  }
  const pending = files.filter((f) => !applied.has(f)), last = [...applied.keys()].sort().at(-1);
  const late = pending.find((f) => last && f < last);
  if (late) throw new MigrationError("MIGRATION_OUT_OF_ORDER", `${late} sorts before already-applied ${last}. Renumber it after the latest applied migration.`);
  return pending;
}

export const pendingMigrations = (pool: pg.Pool, dir: string) => inspect(pool, dir);

export async function runMigrations(pool: pg.Pool, dir: string): Promise<string[]> {
  const c = await pool.connect(), applied: string[] = [];
  try {
    await c.query("select pg_advisory_lock($1)", [LOCK]);
    await c.query("create table if not exists schema_migrations(name text primary key, checksum text not null, applied_at timestamptz not null default now())");
    for (const f of await inspect(c, dir)) {
      const sql = fs.readFileSync(path.join(dir, f), "utf8");
      try { await c.query("begin"); await c.query(sql); await c.query("insert into schema_migrations(name, checksum) values($1,$2)", [f, sum(sql)]); await c.query("commit"); }
      catch (e) { await c.query("rollback").catch(() => {}); throw new MigrationError("MIGRATION_FAILED", `${f}: ${(e as Error).message}`); }
      applied.push(f);
    }
    return applied;
  } finally { await c.query("select pg_advisory_unlock($1)", [LOCK]).catch(() => {}); c.release(); }
}
