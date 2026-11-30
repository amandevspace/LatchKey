import express from "express";
import type pg from "pg";
import type { Config } from "./config.js";
import type { Logger } from "./logger.js";
import { slugSchema } from "@latchkey/shared";

/**
 * Preview origin. Admin-supplied preview HTML/JS runs ONLY here, never on the API or web origin.
 * Defence in depth, none of it UI-only:
 *  1. Separate origin (host or port). It never sets or reads cookies, and the API's host-only session cookie is never sent to it.
 *  2. `Content-Security-Policy: sandbox allow-scripts` gives every response an opaque origin even when opened directly:
 *     no same-origin access, no top navigation, no popups, forms or downloads, and no access to cookies or storage.
 *  3. CSP forbids network access (connect-src 'none'), plugins, framing by anyone except our own origins, and base/form hijacking.
 *  4. Embedders must use <iframe sandbox="allow-scripts" referrerpolicy="no-referrer"> WITHOUT allow-same-origin.
 */
export function createPreviewApp(deps: { config: Config; pool: pg.Pool; logger: Logger }) {
  const { config, pool, logger } = deps, app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set({
      "Content-Security-Policy": ["sandbox allow-scripts", "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", "img-src data: blob:", "font-src data:", "media-src data: blob:",
        "connect-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", `frame-ancestors ${config.allowedOrigins.join(" ")}`].join("; "),
      "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cross-Origin-Opener-Policy": "same-origin", "Cache-Control": "public, max-age=60",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=(), clipboard-write=()",
    });
    next();
  });
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/preview/:slug", async (req, res, next) => {
    try {
      const slug = slugSchema.safeParse(req.params.slug);
      const row = slug.success ? (await pool.query("select p.html from resource_previews p join resources r on r.id = p.resource_id where r.slug = $1 and r.status = 'published'", [slug.data])).rows[0] : null;
      if (!row) return void res.status(404).type("text/plain").send("Not found");
      res.type("text/html; charset=utf-8").send(row.html);
    } catch (e) { next(e); }
  });
  app.use((_req, res) => res.status(404).type("text/plain").send("Not found"));
  app.use((err: unknown, _req: express.Request, res: express.Response, _n: express.NextFunction) => { logger.error("preview error", { err }); res.status(500).type("text/plain").send("Error"); });
  return app;
}
