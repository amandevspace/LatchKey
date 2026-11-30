import type { PublishCheckItem } from "@latchkey/shared";
import { AppError } from "../errors.js";
import { withTx, type Db } from "../db.js";
import { audit, type Actor, type Services } from "../deps.js";

/**
 * The publishing gate. A resource is not public because a row exists; every item must pass.
 * The database independently refuses to publish a version without approved provenance and a license, and refuses a
 * published resource without a published version, so a bug here cannot make an incomplete resource public.
 */
export interface CheckOptions { acceptLicenseChange?: boolean; storageOk?: boolean }
/** `storageOk` lets publish() check object storage BEFORE it takes locks (no network calls while holding row locks). */
export async function publishChecklist(s: Services, db: Db, resourceId: string, versionId: string, o: CheckOptions = {}): Promise<{ ok: boolean; items: PublishCheckItem[] }> {
  const r = (await db.query(`select r.*, (select count(*)::int from resource_tags where resource_id = r.id) tag_count from resources r where r.id=$1`, [resourceId])).rows[0];
  if (!r) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
  const v = (await db.query(`select v.*, vs.state, p.state prov_state, l.id license_exists from resource_versions v join version_states vs on vs.version_id = v.id
    left join resource_provenance p on p.version_id = v.id left join licenses l on l.id = v.license_id where v.id=$1 and v.resource_id=$2`, [versionId, resourceId])).rows[0];
  const items: PublishCheckItem[] = [];
  const add = (key: string, ok: boolean, message: string) => items.push({ key, ok, message: ok ? "OK" : message });
  add("metadata", r.title.length >= 2 && r.short_description.trim().length >= 10 && r.long_description.trim().length >= 20, "Add a short description (10+ characters) and a long description (20+ characters).");
  add("resource_type", !!r.resource_type, "Choose a resource type.");
  const priced = r.access_type !== "free" && r.price_minor > 0;
  add("access_type", ["free", "paid", "premium"].includes(r.access_type) && (r.access_type !== "paid" || r.price_minor > 0), "Choose an access type; paid resources need a price.");
  add("pricing", !priced || (!!r.lemon_variant_id && !!r.lemon_product_id), "Priced resources need the Lemon Squeezy product and variant ids.");
  add("category", !!r.category_id, "Assign a category.");
  add("tags", r.tag_count >= 1, "Assign at least one tag.");
  add("package_version", !!v, "Choose a version that belongs to this resource.");
  const rep = v?.validation_report ?? {};
  add("license", !!v?.license_exists, "The version has no license attached.");
  add("license_consistency", !v || (!!r.license_id && v.license_id === r.license_id) || o.acceptLicenseChange === true,
    r.license_id ? "This version declares a different license than the one advertised for the resource. Confirm the license change to publish." : "The resource has no advertised license. Confirm to adopt the version's license.");
  add("storage_object", !!v && (o.storageOk ?? (await s.storage.exists(v.package_storage_key).catch(() => false))), "The package file is missing from storage.");
  add("manifest", !!rep.ok && rep.manifest?.version === v?.version && rep.manifest?.resourceType === r.resource_type, "The manifest is missing, invalid, or does not match the version and resource type.");
  add("readme", rep.required?.readme === true, "README.md is missing from the package.");
  add("license_file", rep.required?.license === true, "LICENSE.md is missing from the package.");
  add("third_party_assets", rep.required?.thirdPartyAssets === true, "THIRD_PARTY_ASSETS.md is missing from the package.");
  add("validation", rep.ok === true, "The package did not pass validation.");
  add("provenance", v?.prov_state === "approved", "Provenance must be approved (draft, then reviewed, then approved).");
  return { ok: items.every((i) => i.ok), items };
}

/**
 * Policy: the VERSION's license is what a download grants; the RESOURCE's license is what the page advertises. They must agree.
 * Publishing a version whose license differs needs explicit confirmation (acceptLicenseChange), which updates the advertised
 * license and records both values in the audit log. Nothing changes a resource's advertised license silently.
 *
 * Concurrency: object storage is checked first, with no locks held. Then one transaction locks the resource and version rows and
 * re-runs EVERY database-dependent check, so a concurrent edit, archive, rename or second publish either finishes before the
 * checks (and is seen by them) or waits until this transaction ends.
 */
export async function publish(s: Services, a: Actor, resourceId: string, versionId: string, o: { acceptLicenseChange?: boolean } = {}) {
  const key = (await s.pool.query("select package_storage_key from resource_versions where id=$1 and resource_id=$2", [versionId, resourceId])).rows[0]?.package_storage_key as string | undefined;
  const storageOk = !!key && (await s.storage.exists(key).catch(() => false));
  return withTx(s.pool, async (c) => {
    const r = (await c.query("select status, license_id from resources where id=$1 for update", [resourceId])).rows[0];
    if (!r) throw new AppError("RESOURCE_NOT_FOUND", "Resource not found.");
    if (r.status === "archived") throw new AppError("RESOURCE_LOCKED", "Archived resources cannot be published. Restore it to a draft first.");
    const vs = (await c.query("select state from version_states where version_id=$1 for update", [versionId])).rows[0];
    await c.query("select 1 from resource_provenance where version_id=$1 for share", [versionId]);
    if (vs?.state === "published" && r.status === "published") throw new AppError("CONFLICT", "That version is already published.");
    const check = await publishChecklist(s, c, resourceId, versionId, { acceptLicenseChange: o.acceptLicenseChange, storageOk });
    if (!check.ok) throw new AppError("PUBLISH_BLOCKED", "This resource cannot be published yet.", check.items.filter((i) => !i.ok).map((i) => ({ path: i.key, message: i.message })));
    const vLicense = (await c.query("select license_id from resource_versions where id=$1", [versionId])).rows[0].license_id as string;
    if (vs.state === "draft") await c.query("update version_states set state='published', published_at=now(), published_by=$2 where version_id=$1", [versionId, a.id]);
    if (r.license_id !== vLicense) await c.query("update resources set license_id=$2 where id=$1", [resourceId, vLicense]);
    if (r.status !== "published") await c.query("update resources set status='published', published_at=coalesce(published_at, now()) where id=$1", [resourceId]);
    await audit(c, a, "resource.publish", "resource", resourceId, { status: r.status, licenseId: r.license_id }, { status: "published", versionId, licenseId: vLicense, licenseChanged: r.license_id !== vLicense });
  });
}
