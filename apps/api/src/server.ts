import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { createPreviewApp } from "./preview.js";
import { createStorage } from "./storage/factory.js";
import { cleanStaleUploads } from "./resources/versions.js";
import { UPLOAD_DIR } from "./routes/admin.js";
import { bootstrapAdmin } from "./bootstrap.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { ConsoleMailer } from "./email/mailer.js";
import { dispatchPending } from "./email/outbox.js";
import { createLogger } from "./logger.js";
import { pendingMigrations, runMigrations } from "./migrate.js";

let config: ReturnType<typeof loadConfig>;
try { config = loadConfig(); } catch (e) { console.error(`Invalid configuration: ${(e as Error).message}`); process.exit(1); }
const logger = createLogger(config.logLevel), pool = createPool(config.databaseUrl);
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), process.env.MIGRATIONS_DIR ?? "../migrations");
try {
  if (config.autoMigrate) { const a = await runMigrations(pool, dir); if (a.length) logger.info("migrations applied", { migrations: a }); }
  else { const p = await pendingMigrations(pool, dir); if (p.length) throw new Error(`Pending migrations: ${p.join(", ")}. Run "npm run migrate" first.`); }
  await bootstrapAdmin(pool, config, logger);
} catch (e) { logger.error("startup failed", { err: e }); process.exit(1); }

const mailer = new ConsoleMailer(logger);
const worker = setInterval(() => dispatchPending(pool, mailer, logger).catch((err) => logger.error("outbox worker failed", { err })), 10_000);
await cleanStaleUploads(UPLOAD_DIR).catch(() => {});
const storage = createStorage(config);
try { await storage.ready(); } catch (e) { logger.error("storage is not available; refusing to start (no fallback to another store)", { kind: storage.kind, err: e }); process.exit(1); }
const previewServer = createPreviewApp({ config, pool, logger }).listen(config.previewPort, () => logger.info("preview origin listening", { port: config.previewPort, origin: config.previewOrigin }));
const server = createApp({ config, pool, logger, migrationsDir: dir, storage }).listen(config.port, () => logger.info("api listening", { port: config.port, env: config.env }));
const stop = () => { clearInterval(worker); previewServer.close(); server.close(() => pool.end().then(() => process.exit(0))); setTimeout(() => process.exit(1), 10_000).unref(); };
process.on("SIGTERM", stop); process.on("SIGINT", stop);
