import { Router } from "express";
import { catalogQuerySchema, slugSchema } from "@latchkey/shared";
import crypto from "node:crypto";
import { z } from "zod";
import type { Services } from "../deps.js";
import { hmac } from "../auth/tokens.js";
import { authorizeDownload } from "../downloads.js";
import { limiter, requireUser } from "../middleware/index.js";
import { AppError, asyncHandler } from "../errors.js";
import { parse } from "../middleware/index.js";
import { getDetail, listCategories, listPublic, listTags } from "../resources/catalog.js";

/** Public, read-only catalog. Access is always computed on the server from entitlements. */
export function publicResourceRoutes(s: Services) {
  const r = Router(), cfg = s.config, pool = s.pool;
  r.get("/resources", asyncHandler(async (req, res) => { res.set("Cache-Control", "no-store"); res.json(await listPublic(pool, parse(catalogQuerySchema, req.query))); }));
  r.get("/resources/:slug", asyncHandler(async (req, res) => {
    const slug = slugSchema.safeParse(req.params.slug); if (!slug.success) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
    const d = await getDetail(pool, cfg, slug.data, req.user ? { id: req.user.id, role: req.user.role } : null);
    res.set("Cache-Control", "no-store"); // the response depends on who is asking
    if ("redirectSlug" in d) return void res.status(308).set("Location", `/api/resources/${d.redirectSlug}`).json({ redirect: { slug: d.redirectSlug } });
    res.json(d);
  }));
  // Authorizes one download and returns a short-lived signed URL. POST because it has side effects (it may spend a premium credit).
  r.post("/resources/:slug/download", requireUser, limiter(cfg, 60, 15), asyncHandler(async (req, res) => {
    const slug = slugSchema.safeParse(req.params.slug); if (!slug.success) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
    const b = parse(z.object({ versionId: z.string().uuid().optional() }).strict(), req.body ?? {}), idem = req.get("idempotency-key");
    if (idem !== undefined && !/^[A-Za-z0-9_-]{8,64}$/.test(idem)) throw new AppError("VALIDATION_FAILED", "Idempotency-Key must be 8 to 64 letters, digits, hyphens or underscores.");
    const d = await authorizeDownload(s, { id: req.user!.id, role: req.user!.role }, slug.data, { versionId: b.versionId, idempotencyKey: idem, ipHash: req.ip ? hmac(cfg.sessionSecret, req.ip) : undefined });
    res.set("Cache-Control", "no-store"); res.json({ download: d });
  }));
  // Images are private objects: published resources redirect to a short-lived signed URL (admins can also see drafts).
  r.get("/resources/:slug/images/:imageId", asyncHandler(async (req, res) => {
    const slug = slugSchema.safeParse(req.params.slug), id = z.string().uuid().safeParse(req.params.imageId); if (!slug.success || !id.success) throw new AppError("NOT_FOUND", "Not found.");
    const row = (await pool.query("select i.storage_key, i.content_type, r.status from resource_images i join resources r on r.id = i.resource_id where r.slug = $1 and i.id = $2", [slug.data, id.data])).rows[0];
    if (!row || (row.status !== "published" && req.user?.role !== "admin")) throw new AppError("NOT_FOUND", "Not found.");
    const p = await s.storage.presignGet(row.storage_key, { expiresSeconds: 120, contentType: row.content_type, inline: true });
    res.set({ "Cache-Control": "private, max-age=60", "X-Content-Type-Options": "nosniff", Location: p.url }).status(302).end();
  }));
  r.get("/categories", asyncHandler(async (_req, res) => res.json({ items: await listCategories(pool) })));
  r.get("/tags", asyncHandler(async (_req, res) => res.json({ items: await listTags(pool) })));
  return r;
}
