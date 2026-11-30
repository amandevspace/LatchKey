import crypto from "node:crypto";
import type { Request, RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import type { ZodTypeAny, z } from "zod";
import type pg from "pg";
import type { Config } from "../config.js";
import type { Logger } from "../logger.js";
import { AppError } from "../errors.js";
import { COOKIE, loadSession, readCookie } from "../auth/sessions.js";

export const requestContext = (logger: Logger): RequestHandler => (req, res, next) => {
  const inbound = req.get("x-request-id");
  req.id = inbound && /^[\w-]{8,64}$/.test(inbound) ? inbound : crypto.randomUUID();
  res.setHeader("x-request-id", req.id);
  const t = process.hrtime.bigint();
  res.on("finish", () => logger.info("request", { requestId: req.id, userId: req.user?.id, method: req.method, route: req.route?.path ?? req.path, status: res.statusCode, latencyMs: Number((process.hrtime.bigint() - t) / 1_000_000n) }));
  next();
};

/**
 * CSRF policy. Three explicit request categories:
 *  1. Safe methods (GET/HEAD/OPTIONS): not checked. They never change state.
 *  2. Server-to-server endpoints (payment webhooks, ad-provider callbacks): exempt from Origin checks. They never use
 *     the session cookie; they are authenticated by a signature or shared secret in their own handlers.
 *  3. Browser state-changing requests (everything else):
 *     - Origin present: must exactly match APP_URL or ALLOWED_ORIGINS. The Host header is NEVER trusted as an origin.
 *     - Origin missing, Sec-Fetch-Site present and not same-origin/none: it is a browser acting cross-site, rejected.
 *     - Origin missing and a session cookie is attached: rejected (a browser always sends Origin on writes, and a
 *       cookie is the ambient credential CSRF abuses). Server-side callers acting for a user must send Origin: APP_URL.
 *     - Origin missing and no session cookie: allowed (non-browser client with no ambient authority, e.g. curl).
 */
export const SERVER_TO_SERVER_PREFIXES = ["/api/webhooks/", "/api/ad/provider-callback"];
export const originCheck = (cfg: Config): RequestHandler => (req, _res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  const full = req.baseUrl + req.path;
  if (SERVER_TO_SERVER_PREFIXES.some((p) => full.startsWith(p))) return next();
  const deny = (why: string) => next(new AppError("FORBIDDEN", `Cross-origin request blocked (${why}).`));
  const origin = req.get("origin");
  if (origin) return cfg.allowedOrigins.includes(origin) ? next() : deny("origin not allowed");
  const site = req.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return deny("cross-site fetch without Origin");
  if (readCookie(req.headers.cookie, COOKIE)) return deny("missing Origin on a cookie-authenticated request");
  next();
};

export const loadUser = (cfg: Config, pool: pg.Pool): RequestHandler => async (req, _res, next) => {
  try {
    const t = readCookie(req.headers.cookie, COOKIE);
    if (t) { const u = await loadSession(pool, cfg, t); if (u) { req.user = u as Request["user"]; req.sessionToken = t; } }
    next();
  } catch (e) { next(e); }
};
export const requireUser: RequestHandler = (req, _res, next) => next(req.user ? undefined : new AppError("UNAUTHENTICATED", "Log in to continue."));
export const requireAdmin: RequestHandler = (req, _res, next) =>
  next(!req.user ? new AppError("UNAUTHENTICATED", "Log in to continue.") : req.user.role !== "admin" ? new AppError("FORBIDDEN", "Admins only.") : undefined);

export const parse = <S extends ZodTypeAny>(schema: S, body: unknown): z.infer<S> => schema.parse(body ?? {});

export const limiter = (cfg: Config, max: number, windowMin: number): RequestHandler =>
  cfg.isTest ? (_q, _r, n) => n() : rateLimit({ windowMs: windowMin * 60_000, limit: max, standardHeaders: true, legacyHeaders: false,
    handler: (_q, _r, next) => next(new AppError("RATE_LIMITED", "Too many requests. Try again later.")) });
