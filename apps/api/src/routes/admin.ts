import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express, { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { categorySchema, categoryUpdateSchema, createResourceSchema, licenseSchema, previewSchema, provenanceAmendmentSchema, provenanceDraftSchema, publishSchema,
  renameSlugSchema, tagSchema, updateResourceSchema, uuidSchema, versionMetaSchema, RESOURCE_STATUSES } from "@latchkey/shared";
import { AppError, asyncHandler } from "../errors.js";
import { actorOf, type Services } from "../deps.js";
import { parse, requireAdmin } from "../middleware/index.js";
import * as svc from "../resources/service.js";
import * as prov from "../resources/provenance.js";
import { adminDetail } from "../resources/catalog.js";
import { publish, publishChecklist } from "../resources/publish.js";
import { createVersion, recordRejectedUpload } from "../resources/versions.js";
import { removeImage, saveImage, IMAGE_MAX_BYTES } from "../resources/images.js";

export const UPLOAD_DIR = path.join(os.tmpdir(), "latchkey-uploads");
/**
 * Admin API. There is deliberately no DELETE route anywhere: resources are archived, versions and licenses are immutable,
 * provenance is amended, and the audit log is append-only.
 */
export function adminRoutes(s: Services) {
  const r = Router(), act = (req: any) => actorOf(req, s.config), id = (v: unknown) => parse(uuidSchema, v);
  fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
  const upload = multer({ storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_q, _f, cb) => cb(null, `${crypto.randomUUID()}.upload`) }),
    limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 6, fieldSize: 10_000, parts: 10 }, fileFilter: (_q, f, cb) => cb(null, f.fieldname === "file" && /\.zip$/i.test(f.originalname)) });
  const imageUpload = multer({ storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_q, _f, cb) => cb(null, `${crypto.randomUUID()}.upload`) }),
    limits: { fileSize: IMAGE_MAX_BYTES, files: 1, fields: 4, fieldSize: 1000, parts: 6 }, fileFilter: (_q, f, cb) => cb(null, f.fieldname === "file") });
  // Multer-level rejections (oversize, malformed multipart) happen before our handler, so they are recorded here.
  const recorded = (mw: ReturnType<typeof upload.single>): import("express").RequestHandler => (req, res, next) => mw(req, res, (err?: unknown) => {
    if (!err) return next();
    const rid = z.string().uuid().safeParse(req.params.id);
    void recordRejectedUpload(s, act(req), rid.success ? rid.data : null, { filename: undefined }, err).finally(() => next(err));
  });
  r.use(requireAdmin);
  r.use(express.json({ limit: "250kb" })); // previews and code samples can exceed the public limit; reached only by authenticated admins

  r.get("/resources", asyncHandler(async (req, res) => {
    const q = parse(z.object({ status: z.enum(RESOURCE_STATUSES).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) }), req.query);
    const w = q.status ? "where status=$1" : "", p = q.status ? [q.status] : [];
    const total = (await s.pool.query(`select count(*)::int n from resources ${w}`, p)).rows[0].n;
    const rows = (await s.pool.query(`select id, slug, title, status, access_type, resource_type, price_minor, featured, updated_at from resources ${w} order by updated_at desc, id limit $${p.length + 1} offset $${p.length + 2}`, [...p, q.limit, (q.page - 1) * q.limit])).rows;
    res.json({ items: rows, page: q.page, limit: q.limit, total, hasNext: q.page * q.limit < total });
  }));
  r.get("/resources/:id", asyncHandler(async (req, res) => res.json({ resource: await adminDetail(s.pool, id(req.params.id)) })));
  r.post("/resources", asyncHandler(async (req, res) => { const rid = await svc.createResource(s, act(req), parse(createResourceSchema, req.body)); res.status(201).json({ resource: await adminDetail(s.pool, rid) }); }));
  r.patch("/resources/:id", asyncHandler(async (req, res) => { await svc.updateResource(s, act(req), id(req.params.id), parse(updateResourceSchema, req.body)); res.json({ resource: await adminDetail(s.pool, id(req.params.id)) }); }));
  r.post("/resources/:id/slug", asyncHandler(async (req, res) => { await svc.renameSlug(s, act(req), id(req.params.id), parse(renameSlugSchema, req.body).slug); res.json({ resource: await adminDetail(s.pool, id(req.params.id)) }); }));
  r.post("/resources/:id/archive", asyncHandler(async (req, res) => { await svc.setStatus(s, act(req), id(req.params.id), "archived"); res.json({ resource: await adminDetail(s.pool, id(req.params.id)) }); }));
  r.post("/resources/:id/restore", asyncHandler(async (req, res) => { await svc.setStatus(s, act(req), id(req.params.id), "draft"); res.json({ resource: await adminDetail(s.pool, id(req.params.id)) }); }));
  r.put("/resources/:id/preview", asyncHandler(async (req, res) => { await svc.setPreview(s, act(req), id(req.params.id), parse(previewSchema, req.body).html); res.json({ ok: true }); }));

  r.post("/resources/:id/versions", recorded(upload.single("file")), asyncHandler(async (req, res) => {
    const tmp = req.file?.path, rid = z.string().uuid().safeParse(req.params.id), info = { version: typeof req.body?.version === "string" ? req.body.version : undefined, filename: req.file?.originalname, size: req.file?.size };
    try {
      if (!tmp) throw new AppError("INVALID_PACKAGE", "Attach the resource package as a .zip file in the 'file' field.");
      const meta = parse(versionMetaSchema, req.body), vid = await createVersion(s, act(req), id(req.params.id), { ...meta, filename: req.file?.originalname }, tmp);
      res.status(201).json({ versionId: vid, resource: await adminDetail(s.pool, id(req.params.id)) });
    } catch (e) { await recordRejectedUpload(s, act(req), rid.success ? rid.data : null, info, e); throw e; }
    finally { if (tmp) await fs.promises.rm(tmp, { force: true }); } // also covers failures before createVersion runs
  }));
  r.get("/resources/:id/images", asyncHandler(async (req, res) => res.json({ items: (await s.pool.query("select id, kind, position, content_type, byte_size, alt, created_at from resource_images where resource_id=$1 order by kind desc, position", [id(req.params.id)])).rows })));
  r.put("/resources/:id/images/thumbnail", imageUpload.single("file"), asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError("VALIDATION_FAILED", "Attach an image in the 'file' field."); res.json({ id: await saveImage(s, act(req), id(req.params.id), "thumbnail", req.file.path, String(req.body?.alt ?? "")) });
  }));
  r.post("/resources/:id/images", imageUpload.single("file"), asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError("VALIDATION_FAILED", "Attach an image in the 'file' field."); res.status(201).json({ id: await saveImage(s, act(req), id(req.params.id), "gallery", req.file.path, String(req.body?.alt ?? "")) });
  }));
  r.delete("/resources/:id/images/:imageId", asyncHandler(async (req, res) => { await removeImage(s, act(req), id(req.params.id), id(req.params.imageId)); res.json({ ok: true }); }));
  r.get("/upload-attempts", asyncHandler(async (req, res) => {
    const q = parse(z.object({ outcome: z.enum(["accepted", "rejected"]).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
    res.json({ items: (await s.pool.query(`select a.id, a.created_at, a.outcome, a.error_code, a.problems, a.version, a.filename, a.byte_size, a.resource_id, r.title resource_title, u.name admin_name
      from upload_attempts a left join resources r on r.id = a.resource_id join users u on u.id = a.admin_id ${q.outcome ? "where a.outcome = $2" : ""} order by a.created_at desc limit $1`, q.outcome ? [q.limit, q.outcome] : [q.limit])).rows });
  }));
  // Real operational data only: every number below is a query over the live tables.
  r.get("/dashboard", asyncHandler(async (_req, res) => {
    const n = async (sql: string) => Number((await s.pool.query(sql)).rows[0].n);
    const status = Object.fromEntries((await s.pool.query("select status, count(*)::int n from resources group by status")).rows.map((x: any) => [x.status, x.n]));
    res.json({
      resources: { draft: status.draft ?? 0, published: status.published ?? 0, archived: status.archived ?? 0 },
      versions: { validatedDraft: await n("select count(*) n from version_states vs join resource_versions v on v.id = vs.version_id where vs.state = 'draft' and (v.validation_report->>'ok') = 'true'"), published: await n("select count(*) n from version_states where state = 'published'") },
      failedValidationLast7Days: await n("select count(*) n from upload_attempts where outcome = 'rejected' and created_at > now() - interval '7 days'"),
      downloadsLast7Days: await n("select count(*) n from downloads where created_at > now() - interval '7 days'"),
      drafts: (await s.pool.query("select r.id, r.title, r.updated_at, (select count(*)::int from resource_versions v where v.resource_id = r.id) versions from resources r where r.status = 'draft' order by r.updated_at desc limit 10")).rows,
      recentUploads: (await s.pool.query(`select a.id, a.created_at, a.outcome, a.version, a.filename, a.error_code, r.title resource_title from upload_attempts a left join resources r on r.id = a.resource_id order by a.created_at desc limit 10`)).rows,
    });
  }));
  r.get("/resources/:id/publish-check", asyncHandler(async (req, res) => res.json(await publishChecklist(s, s.pool, id(req.params.id), id(req.query.versionId), { acceptLicenseChange: req.query.acceptLicenseChange === "true" }))));
  r.post("/resources/:id/publish", asyncHandler(async (req, res) => { const b = parse(publishSchema, req.body); await publish(s, act(req), id(req.params.id), b.versionId, { acceptLicenseChange: b.acceptLicenseChange }); res.json({ resource: await adminDetail(s.pool, id(req.params.id)) }); }));

  r.put("/versions/:versionId/provenance", asyncHandler(async (req, res) => res.json({ id: await prov.saveDraft(s, act(req), id(req.params.versionId), parse(provenanceDraftSchema, req.body)) })));
  for (const [path_, to] of [["review", "reviewed"], ["approve", "approved"], ["send-back", "draft"]] as const)
    r.post(`/versions/:versionId/provenance/${path_}`, asyncHandler(async (req, res) => { await prov.transition(s, act(req), id(req.params.versionId), to); res.json({ ok: true, state: to }); }));
  r.post("/versions/:versionId/provenance/amendments", asyncHandler(async (req, res) => res.status(201).json({ id: await prov.amend(s, act(req), id(req.params.versionId), parse(provenanceAmendmentSchema, req.body)) })));
  r.get("/versions/:versionId/provenance", asyncHandler(async (req, res) => {
    const p = (await s.pool.query("select * from resource_provenance where version_id=$1", [id(req.params.versionId)])).rows[0];
    if (!p) throw new AppError("RESOURCE_NOT_FOUND", "No provenance record yet.");
    res.json({ provenance: p, amendments: (await s.pool.query("select id, amended_by, reason, changes, created_at from resource_provenance_amendments where provenance_id=$1 order by created_at", [p.id])).rows });
  }));

  r.get("/categories", asyncHandler(async (_q, res) => res.json({ items: (await s.pool.query("select * from categories order by name")).rows })));
  r.post("/categories", asyncHandler(async (req, res) => res.status(201).json({ id: await svc.createCategory(s, act(req), parse(categorySchema, req.body)) })));
  r.patch("/categories/:id", asyncHandler(async (req, res) => { await svc.updateCategory(s, act(req), id(req.params.id), parse(categoryUpdateSchema, req.body)); res.json({ ok: true }); }));
  r.get("/tags", asyncHandler(async (_q, res) => res.json({ items: (await s.pool.query("select * from tags order by name")).rows })));
  r.post("/tags", asyncHandler(async (req, res) => res.status(201).json({ id: await svc.createTag(s, act(req), parse(tagSchema, req.body)) })));
  r.get("/licenses", asyncHandler(async (_q, res) => res.json({ items: (await s.pool.query("select id, license_type, version, title, created_at from licenses order by created_at desc")).rows })));
  r.post("/licenses", asyncHandler(async (req, res) => res.status(201).json({ id: await svc.createLicense(s, act(req), parse(licenseSchema, req.body)) })));
  r.get("/audit-logs", asyncHandler(async (req, res) => {
    const q = parse(z.object({ entityId: z.string().max(80).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
    res.json({ items: (await s.pool.query(`select id, admin_id, action, entity_type, entity_id, before, after, request_id, created_at from admin_audit_logs ${q.entityId ? "where entity_id=$2" : ""} order by id desc limit $1`, q.entityId ? [q.limit, q.entityId] : [q.limit])).rows });
  }));
  return r;
}
