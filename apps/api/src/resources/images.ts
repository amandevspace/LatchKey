import crypto from "node:crypto";
import fs from "node:fs";
import { AppError } from "../errors.js";
import { withTx } from "../db.js";
import { audit, type Actor, type Services } from "../deps.js";

export const IMAGE_MAX_BYTES = 2 * 1024 * 1024, GALLERY_MAX = 8;
const TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const;
/** Detects the image type from its leading bytes. The filename and the declared MIME type are never trusted. SVG and GIF are not accepted. */
export async function sniffImage(file: string): Promise<{ contentType: (typeof TYPES)[keyof typeof TYPES]; ext: keyof typeof TYPES; size: number; sha256: string }> {
  const st = await fs.promises.stat(file);
  if (st.size === 0 || st.size > IMAGE_MAX_BYTES) throw new AppError("VALIDATION_FAILED", `Images must be between 1 byte and ${IMAGE_MAX_BYTES / 1024 / 1024} MB.`);
  const fh = await fs.promises.open(file, "r"), b = Buffer.alloc(16);
  try { await fh.read(b, 0, 16, 0); } finally { await fh.close(); }
  const ext = b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? "png" : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "jpg"
    : b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" ? "webp" : null;
  if (!ext) throw new AppError("VALIDATION_FAILED", "Only PNG, JPEG and WebP images are accepted (checked by file content, not by name).");
  const sha256 = await new Promise<string>((ok, no) => { const h = crypto.createHash("sha256"); fs.createReadStream(file).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", no); });
  return { contentType: TYPES[ext], ext, size: st.size, sha256 };
}
const unreferenced = async (s: Services, key: string) => !(await s.pool.query("select 1 from resource_images where storage_key=$1", [key])).rowCount;

/** Stores an image in private storage and records it. The temp file is always removed; no orphaned object is left on failure. */
export async function saveImage(s: Services, a: Actor, resourceId: string, kind: "thumbnail" | "gallery", tmp: string, alt: string) {
  try {
    const r = (await s.pool.query("select status from resources where id=$1", [resourceId])).rows[0];
    if (!r) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
    if (r.status === "archived") throw new AppError("RESOURCE_LOCKED", "Archived resources cannot be edited.");
    if (alt.length > 200) throw new AppError("VALIDATION_FAILED", "Alt text can be at most 200 characters.");
    if (kind === "gallery" && (await s.pool.query("select count(*)::int n from resource_images where resource_id=$1 and kind='gallery'", [resourceId])).rows[0].n >= GALLERY_MAX) throw new AppError("CONFLICT", `A resource can have at most ${GALLERY_MAX} gallery images.`);
    const img = await sniffImage(tmp), imageId = crypto.randomUUID(), key = `images/${resourceId}/${imageId}.${img.ext}`; // one object per image row, so identical bytes can serve as both thumbnail and gallery image
    await s.storage.put(key, tmp, { contentType: img.contentType });
    let replaced: string | undefined;
    try {
      const id = await withTx(s.pool, async (c) => {
        if (kind === "thumbnail") { const old = (await c.query("delete from resource_images where resource_id=$1 and kind='thumbnail' returning storage_key", [resourceId])).rows[0]; replaced = old?.storage_key; }
        const pos = kind === "gallery" ? (await c.query("select coalesce(max(position)+1,0)::int p from resource_images where resource_id=$1 and kind='gallery'", [resourceId])).rows[0].p : 0;
        const row = (await c.query("insert into resource_images(id,resource_id,kind,position,storage_key,content_type,byte_size,sha256,alt,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id", [imageId, resourceId, kind, pos, key, img.contentType, img.size, img.sha256, alt, a.id])).rows[0].id as string;
        await audit(c, a, `resource.image_${kind}`, "resource", resourceId, undefined, { imageId: row, sha256: img.sha256, bytes: img.size });
        return row;
      });
      if (replaced && replaced !== key && (await unreferenced(s, replaced))) await s.storage.remove(replaced).catch((err) => s.logger.warn("could not remove replaced image", { err }));
      return id;
    } catch (e) { if (await unreferenced(s, key)) await s.storage.remove(key).catch(() => {}); throw e; }
  } finally { await fs.promises.rm(tmp, { force: true }); }
}
export async function removeImage(s: Services, a: Actor, resourceId: string, imageId: string) {
  const key = await withTx(s.pool, async (c) => {
    const st = (await c.query("select status from resources where id=$1 for update", [resourceId])).rows[0];
    if (!st) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found."); if (st.status === "archived") throw new AppError("RESOURCE_LOCKED", "Archived resources cannot be edited.");
    const row = (await c.query("delete from resource_images where id=$1 and resource_id=$2 returning storage_key, kind", [imageId, resourceId])).rows[0];
    if (!row) throw new AppError("NOT_FOUND", "Image not found.");
    await audit(c, a, "resource.image_remove", "resource", resourceId, { imageId, kind: row.kind }, undefined); return row.storage_key as string;
  });
  if (await unreferenced(s, key)) await s.storage.remove(key).catch((err) => s.logger.warn("could not remove image object", { err }));
}
