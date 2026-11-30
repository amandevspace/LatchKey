import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { runMigrations } from "./migrate.js";

const cfg = loadConfig(), pool = createPool(cfg.databaseUrl, 1);
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), process.env.MIGRATIONS_DIR ?? "../migrations");
try { const a = await runMigrations(pool, dir); console.log(a.length ? `Applied: ${a.join(", ")}` : "No pending migrations."); }
catch (e) { console.error((e as Error).message); process.exitCode = 1; }
finally { await pool.end(); }
