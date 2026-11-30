import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConfigError, loadConfig } from "../src/config.js";
import { createLogger, scrub } from "../src/logger.js";
import { pendingMigrations, runMigrations } from "../src/migrate.js";
import { LoginThrottle } from "../src/auth/throttle.js";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { bootstrapAdmin } from "../src/bootstrap.js";
import { MigrationError } from "../src/migrate.js";
import { createTestDb, MIGRATIONS, startTestApp } from "./helpers.js";

const base = { DATABASE_URL: "postgres://x/y" };
test("config: production refuses unsafe settings", () => {
  assert.throws(() => loadConfig({ ...base, NODE_ENV: "production" }), (e: Error) => e instanceof ConfigError && /SESSION_SECRET/.test(e.message) && /EMAIL_PROVIDER=console/.test(e.message) && /https/.test(e.message));
  assert.throws(() => loadConfig({ NODE_ENV: "development" }), /DATABASE_URL/);
  assert.equal(loadConfig({ ...base, NODE_ENV: "development" }).autoMigrate, true);
  assert.equal(loadConfig({ ...base, NODE_ENV: "development", ALLOWED_ORIGINS: "https://a.com, https://b.com" }).allowedOrigins.length, 3);
});
test("logger redacts secrets, tokens, cookies and passwords", () => {
  const lines: string[] = [], log = createLogger("debug", (l) => lines.push(l));
  log.info("x", { requestId: "r1", password: "hunter2", nested: { sessionToken: "abc", authorization: "Bearer z", ok: 1 }, headers: { cookie: "sid=1", signature: "s" } });
  assert.ok(!lines[0]!.match(/hunter2|abc|Bearer|sid=1/)); assert.match(lines[0]!, /requestId/);
  assert.equal((scrub({ api_key: "k" }) as any).api_key, "[redacted]");
  const quiet: string[] = [], l2 = createLogger("error", (l) => quiet.push(l)); l2.info("hidden"); assert.equal(quiet.length, 0);
});
const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const copyMigrations = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "mig-")); for (const f of fs.readdirSync(MIGRATIONS)) fs.copyFileSync(path.join(MIGRATIONS, f), path.join(d, f)); return d; };
const bootServer = (dbUrl: string, dir: string, autoMigrate: "true" | "false") => spawnSync("node", ["--import", "tsx", "src/server.ts"], {
  cwd: API_DIR, encoding: "utf8", timeout: 30_000,
  env: { ...process.env, NODE_ENV: "development", DATABASE_URL: dbUrl, MIGRATIONS_DIR: dir, AUTO_MIGRATE: autoMigrate, PORT: String(4700 + Math.floor(Math.random() * 200)), LOG_LEVEL: "info" } });

test("migrations: idempotent, concurrent-safe, applied in order", async () => {
  const db = await createTestDb();
  try {
    const [a, b] = await Promise.all([runMigrations(db.pool, MIGRATIONS), runMigrations(db.pool, MIGRATIONS)]);
    assert.equal(a.length + b.length, fs.readdirSync(MIGRATIONS).length); // each migration applied exactly once across both runners
    assert.deepEqual(await pendingMigrations(db.pool, MIGRATIONS), []);
    assert.deepEqual(await runMigrations(db.pool, MIGRATIONS), []);
  } finally { await db.drop(); }
});
test("migration integrity: modified, deleted and out-of-order migrations are detected by BOTH the runner and the pending check", async () => {
  const db = await createTestDb();
  try {
    await runMigrations(db.pool, MIGRATIONS);
    const dir = copyMigrations();
    fs.appendFileSync(path.join(dir, "001_init.sql"), "\n-- edited after apply\n");
    for (const run of [pendingMigrations, runMigrations]) await assert.rejects(run(db.pool, dir), (e: Error) => e instanceof MigrationError && e.code === "MIGRATION_CHECKSUM_MISMATCH" && /MIGRATION_CHECKSUM_MISMATCH/.test(e.message));
    fs.copyFileSync(path.join(MIGRATIONS, "001_init.sql"), path.join(dir, "001_init.sql"));
    fs.rmSync(path.join(dir, "002_phase1_hardening.sql"));
    for (const run of [pendingMigrations, runMigrations]) await assert.rejects(run(db.pool, dir), (e: Error) => e instanceof MigrationError && e.code === "MIGRATION_MISSING");
    fs.copyFileSync(path.join(MIGRATIONS, "002_phase1_hardening.sql"), path.join(dir, "002_phase1_hardening.sql"));
    fs.writeFileSync(path.join(dir, "001_late.sql"), "select 1;");
    await assert.rejects(pendingMigrations(db.pool, dir), (e: Error) => e instanceof MigrationError && e.code === "MIGRATION_OUT_OF_ORDER");
    fs.rmSync(path.join(dir, "001_late.sql")); fs.writeFileSync(path.join(dir, "009_bad.sql"), "select * from table_that_does_not_exist;");
    await assert.rejects(runMigrations(db.pool, dir), (e: Error) => e instanceof MigrationError && e.code === "MIGRATION_FAILED");
    assert.deepEqual(await pendingMigrations(db.pool, dir), ["009_bad.sql"]); // the failed migration left no partial state or history
  } finally { await db.drop(); }
});
test("startup fails (exit 1) on modified, deleted and pending migrations, with AUTO_MIGRATE both on and off", async () => {
  const db = await createTestDb();
  try {
    await runMigrations(db.pool, MIGRATIONS);
    const modified = copyMigrations(); fs.appendFileSync(path.join(modified, "002_phase1_hardening.sql"), "\n-- tampered\n");
    const deleted = copyMigrations(); fs.rmSync(path.join(deleted, "002_phase1_hardening.sql"));
    const pending = copyMigrations(); fs.writeFileSync(path.join(pending, "009_new.sql"), "select 1;");
    for (const auto of ["false", "true"] as const) {
      for (const [dir, code] of [[modified, "MIGRATION_CHECKSUM_MISMATCH"], [deleted, "MIGRATION_MISSING"]] as const) {
        const r = bootServer(db.url, dir, auto); assert.equal(r.status, 1, `${code} auto=${auto}: ${r.stderr}`); assert.match(r.stdout + r.stderr, new RegExp(code));
      }
    }
    const r = bootServer(db.url, pending, "false"); assert.equal(r.status, 1); assert.match(r.stdout, /Pending migrations: 009_new\.sql/);
  } finally { await db.drop(); }
});
test("fresh database: migrate, bootstrap the first admin, log in", async () => {
  const t = await startTestApp({ ADMIN_EMAIL: "root@example.com", ADMIN_PASSWORD: "a-long-admin-password" });
  try {
    assert.equal(await bootstrapAdmin(t.pool, t.config, t.logger), true);
    const c = t.client(); assert.equal((await c.post("/api/auth/login", { email: "root@example.com", password: "a-long-admin-password" })).status, 200);
    assert.equal((await c.get("/api/admin/whoami")).status, 200);
  } finally { await t.close(); }
});

test("throttle unit: free failures, doubling backoff capped at 15 minutes, reset on success and idle", () => {
  let now = 1_000_000; const th = new LoginThrottle(() => now);
  for (let i = 0; i < 3; i++) { th.recordFailure("a@x.com", "ip1"); assert.equal(th.check("a@x.com", "ip1").blocked, null); }
  const delays: number[] = [];
  for (let i = 0; i < 12; i++) { th.recordFailure("a@x.com", "ip1"); const c = th.check("a@x.com", "ip1"); delays.push(c.retryAfterSec); now += c.retryAfterSec * 1000 + 1; }
  assert.deepEqual(delays.slice(0, 5), [5, 10, 20, 40, 80]); assert.equal(Math.max(...delays), 900);
  th.recordFailure("a@x.com", "ip1"); th.recordSuccess("a@x.com", "ip1"); assert.equal(th.check("a@x.com", "ip1").blocked, null);
  assert.equal(th.check("a@x.com", "ip2").blocked, null); // different IP never affected by ip1's pair state
  for (let i = 0; i < 4; i++) th.recordFailure("b@x.com", "ip1"); now += 2 * 3600_000; th.recordFailure("b@x.com", "ip1"); assert.equal(th.check("b@x.com", "ip1").blocked, null); // idle reset
});
test("config: allowed origins are normalized and validated; Host is not part of the allowlist", () => {
  assert.deepEqual(loadConfig({ ...base, NODE_ENV: "test", APP_URL: "http://localhost:3000/some/path", ALLOWED_ORIGINS: "https://www.example.com/" }).allowedOrigins, ["http://localhost:3000", "https://www.example.com"]);
  assert.throws(() => loadConfig({ ...base, NODE_ENV: "test", ALLOWED_ORIGINS: "not a url" }), ConfigError);
  assert.throws(() => loadConfig({ ...base, NODE_ENV: "test", ALLOWED_ORIGINS: "ftp://files.example.com" }), /http or https/);
});
