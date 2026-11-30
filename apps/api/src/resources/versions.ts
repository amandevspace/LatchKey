import fs from "node:fs";
import type { ResourceType } from "@latchkey/shared";
import { AppError } from "../errors.js";
import { withTx } from "../db.js";
import { audit, type Actor, type Services } from "../deps.js";
import { validatePackage } from "./package-validator.js";

/**
 * Validates an uploaded package, stores it privately, and records an immutable version in the draft state.
 * The temporary upload is ALWAYS removed, whether validation succeeds or fails.
 */
export async function createVersion(s: Services, a: Actor, resourceId: string, meta: { version: string; licenseId: string; releaseNotes: string; filename?: string }, tmpFile: string) {
  try {
    const res = (await s.pool.query("select id, resource_type, status from resources where id=$1", [resourceId])).rows[0];
    if (!res) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
    if (res.status === "archived") throw new AppError("RESOURCE_LOCKED", "Archived resources cannot receive new versions. Restore it first.");
    if (!(await s.pool.query("select 1 from licenses where id=$1", [meta.licenseId])).rowCount) throw new AppError("VALIDATION_FAILED", "That license does not exist.");
    if ((await s.pool.query("select 1 from resource_versions where resource_id=$1 and version=$2", [resourceId, meta.version])).rowCount) throw new AppError("CONFLICT", "That version already exists for this resource. Release a new version number.");
    const { report, sha256, size } = await validatePackage(tmpFile, { version: meta.version, resourceType: res.resource_type as ResourceType });
    const key = `resources/${resourceId}/${meta.version}/${sha256}.zip`;
    await s.storage.put(key, tmpFile);
    try {
      return await withTx(s.pool, async (c) => {
        const id = (await c.query(`insert into resource_versions(resource_id, version, release_notes, package_storage_key, manifest, file_size, checksum_sha256, created_by, license_id, validation_report)
          values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`, [resourceId, meta.version, meta.releaseNotes, key, JSON.stringify(report.manifest), size, sha256, a.id, meta.licenseId, JSON.stringify(report)])).rows[0].id as string;
        await c.query("insert into version_states(version_id) values($1)", [id]);
        await c.query("insert into upload_attempts(resource_id, admin_id, version, filename, byte_size, outcome, version_id) values($1,$2,$3,$4,$5,'accepted',$6)", [resourceId, a.id, meta.version, meta.filename ?? null, size, id]);
        await audit(c, a, "version.create", "resource_version", id, undefined, { resourceId, version: meta.version, sha256, size });
        return id;
      });
    } catch (e) {
      // Remove the stored object only if no committed version references it (a concurrent upload of the same version may own it).
      if (!(await s.pool.query("select 1 from resource_versions where package_storage_key=$1", [key])).rowCount) await s.storage.remove(key).catch(() => {});
      throw e;
    }
  } finally { await fs.promises.rm(tmpFile, { force: true }); }
}
/** Removes abandoned uploads (a crash between receiving and cleaning up). Called at startup. */
export async function cleanStaleUploads(dir: string, maxAgeMs = 3600_000) {
  for (const f of await fs.promises.readdir(dir).catch(() => [])) { const p = `${dir}/${f}`; const st = await fs.promises.stat(p).catch(() => null); if (st?.isFile() && Date.now() - st.mtimeMs > maxAgeMs) await fs.promises.rm(p, { force: true }); }
}

/** Records a rejected upload for the dashboard. Never throws: failing to log must not hide the real error. */
export async function recordRejectedUpload(s: Services, a: Actor, resourceId: string | null, info: { version?: string; filename?: string; size?: number }, err: unknown) {
  const e = err as { code?: string; details?: { message: string }[]; message?: string };
  await s.pool.query("insert into upload_attempts(resource_id, admin_id, version, filename, byte_size, outcome, error_code, problems) values($1,$2,$3,$4,$5,'rejected',$6,$7)",
    [resourceId, a.id, info.version?.slice(0, 40) ?? null, info.filename?.slice(0, 200) ?? null, info.size ?? null, typeof e.code === "string" ? e.code.slice(0, 40) : "ERROR", JSON.stringify((e.details ?? [{ message: e.message ?? "failed" }]).map((d) => d.message).slice(0, 20))]).catch(() => {});
}
