import express from "express";
import helmet from "helmet";
import type pg from "pg";
import type { Config } from "./config.js";
import type { Logger } from "./logger.js";
import { errorHandler, notFound } from "./errors.js";
import { loadUser, originCheck, requestContext, requireAdmin } from "./middleware/index.js";
import { authRoutes } from "./routes/auth.js";
import { adminRoutes } from "./routes/admin.js";
import { accountRoutes } from "./routes/account.js";
import { publicResourceRoutes } from "./routes/resources.js";
import { LocalDiskStorage, type StorageProvider } from "./storage/index.js";
import { LoginThrottle } from "./auth/throttle.js";
import { pendingMigrations } from "./migrate.js";

export function createApp(deps: { config: Config; pool: pg.Pool; logger: Logger; migrationsDir: string; storage: StorageProvider; now?: () => number }) {
  const { config, pool, logger } = deps, app = express(), throttle = new LoginThrottle(deps.now);
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(requestContext(logger));
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } }));
  // Webhook routes (Phase 4) must be mounted here, before express.json(), so they receive the raw body.
  // Liveness: the process is up. Readiness: the database answers and every migration is applied and unmodified.
  // Neither response contains database details; failures are logged server-side.
  const alive: express.RequestHandler = (_req, res) => res.json({ status: "ok" });
  const ready: express.RequestHandler = async (_req, res) => {
    try { await pool.query("select 1"); await deps.storage.ready(); const p = await pendingMigrations(pool, deps.migrationsDir); if (p.length) throw new Error(`pending migrations: ${p.join(", ")}`); res.json({ status: "ready" }); }
    catch (err) { logger.warn("readiness check failed", { err }); res.status(503).json({ status: "not_ready" }); }
  };
  app.get(["/health", "/api/health"], alive);
  app.get(["/ready", "/api/ready"], ready);
  // Public and auth routes accept small JSON bodies. Admin routes parse their own larger bodies, but only AFTER the admin check passes.
  const json = express.json({ limit: "20kb" });
  app.use((req, res, next) => (req.path.startsWith("/api/admin") ? next() : json(req, res, next)));
  app.use("/api", originCheck(config));
  app.use("/api", loadUser(config, pool));
  if (deps.storage instanceof LocalDiskStorage && !config.isProd) // DEVELOPMENT ONLY stand-in for a storage provider's signed URLs
    app.get("/api/dev-storage/:token", (req, res) => { const r = (deps.storage as LocalDiskStorage).resolve(String(req.params.token)); if (!r) return void res.status(403).json({ error: { code: "FORBIDDEN", message: "This link is invalid or has expired." } });
      res.setHeader("X-Content-Type-Options", "nosniff"); if (r.contentType) res.type(r.contentType); res.setHeader("Content-Disposition", `${r.inline ? "inline" : "attachment"}${r.filename ? `; filename="${r.filename}"` : ""}`); res.sendFile(r.file); });
  app.use("/api/auth", authRoutes(config, pool, throttle));
  app.use("/api", publicResourceRoutes({ config, pool, logger, storage: deps.storage }));
  app.use("/api/account", accountRoutes({ config, pool, logger, storage: deps.storage }));
  app.get("/api/integrations/status", (_req, res) => res.json({ downloads: "ready", storage: deps.storage.kind === "r2" ? "r2" : "local_development_only", payments: "not_ready", rewardedAds: "not_ready", email: config.emailProvider === "console" ? "development_only" : "ready" }));
  app.use("/api/admin", adminRoutes({ config, pool, logger, storage: deps.storage }));
  app.get("/api/admin/whoami", requireAdmin, (req, res) => res.json({ user: req.user }));
  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
