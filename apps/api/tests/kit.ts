import assert from "node:assert/strict";
import { CHECKLIST } from "./fixtures.js";
import { goodPackage } from "./zip.js";
import type { startTestApp } from "./helpers.js";

type T = Awaited<ReturnType<typeof startTestApp>>;
/** API-level helpers for building resources through the real admin endpoints. */
export async function kit(t: T) {
  const q = async (sql: string, p: unknown[] = []) => (await t.pool.query(sql, p)).rows;
  const admin = await t.signup(); await t.pool.query("update users set role='admin' where id=$1", [admin.id]);
  const ok = async (r: Promise<{ status: number; j: any }>, status = 201) => { const x = await r; assert.equal(x.status, status, JSON.stringify(x.j)); return x.j; };
  const category = async (slug: string, name = slug) => (await ok(admin.post("/api/admin/categories", { slug, name }))).id as string;
  const tag = async (slug: string, name = slug) => (await ok(admin.post("/api/admin/tags", { slug, name }))).id as string;
  const license = async (version = "1.0", over: Record<string, unknown> = {}) => (await ok(admin.post("/api/admin/licenses", { licenseType: "commercial", version, title: "Commercial license", bodyMarkdown: "You may use this in your own products. Resale of the files is not permitted.", ...over }))).id as string;
  const base = await Promise.all([category("base-cat", "Base"), tag("base-tag", "Base tag"), license("base")]);
  const [cat, tg, lic] = base;
  const body = (o: Record<string, unknown> = {}) => ({ title: "Glass Login", shortDescription: "A short description that is long enough.", longDescription: "A longer description that explains the resource in some detail.", resourceType: "component", accessType: "free", categoryId: cat, tagIds: [tg], licenseId: lic, ...o });
  const create = async (o: Record<string, unknown> = {}) => (await ok(admin.post("/api/admin/resources", body(o)))).resource;
  const addVersion = async (id: string, version = "1.0.0", type = "component", licenseId = lic) => (await ok(admin.upload(`/api/admin/resources/${id}/versions`, { version, licenseId, releaseNotes: `Release ${version}` }, goodPackage({ version, type })))).versionId as string;
  const provenance = { origin: "ai_assisted_original", humanReviewed: true, humanRefined: true, thirdPartyAssets: [], thirdPartyLicenseVerified: true, checklist: CHECKLIST };
  const approve = async (versionId: string) => { await ok(admin.put(`/api/admin/versions/${versionId}/provenance`, provenance), 200); await ok(admin.post(`/api/admin/versions/${versionId}/provenance/review`), 200); await ok(admin.post(`/api/admin/versions/${versionId}/provenance/approve`), 200); };
  const publish = (id: string, versionId: string) => admin.post(`/api/admin/resources/${id}/publish`, { versionId });
  const publishNew = async (o: Record<string, unknown> = {}, version = "1.0.0") => {
    const r = await create(o), v = await addVersion(r.id, version, (o.resourceType as string) ?? "component"); await approve(v); await ok(publish(r.id, v), 200); return { id: r.id as string, slug: r.slug as string, versionId: v };
  };
  const snapshot = async () => (await q("select snapshot_license($1) id", [lic]))[0].id as string;
  let n = 0;
  /** Gives a user a real purchase entitlement (order, order item, license snapshot) the way the payment webhook will in Phase 4. */
  const purchase = async (userId: string, resourceId: string) => {
    const snap = await snapshot(), o = (await q("insert into orders(provider_order_id,status,currency,amount_minor,user_id) values($1,'paid','USD',900,$2) returning id", [`o${++n}-${Math.random()}`, userId]))[0].id;
    const oi = (await q("insert into order_items(order_id,resource_id,provider_variant_id,provider_order_item_id,license_snapshot_id) values($1,$2,'v',$3,$4) returning id", [o, resourceId, `oi${n}-${Math.random()}`, snap]))[0].id;
    return (await q("insert into entitlements(user_id,resource_id,source,scope,order_item_id,license_snapshot_id) values($1,$2,'purchase','resource',$3,$4) returning id", [userId, resourceId, oi, snap]))[0].id as string;
  };
  /** An ad unlock (Phase 5 creates these through the ad flow). */
  const unlock = async (userId: string, o: { credits?: number; hours?: number } = {}) => {
    const s = (await q("insert into ad_sessions(user_id,provider,expires_at) values($1,'mock', now() + interval '5 minutes') returning id", [userId]))[0].id;
    const rw = (await q("insert into ad_rewards(user_id,ad_session_id,provider) values($1,$2,'mock') returning id", [userId, s]))[0].id;
    return (await q("insert into entitlements(user_id,source,scope,ad_reward_id,download_credits,expires_at) values($1,'ad_unlock','all_premium',$2,$3, now() + make_interval(hours => $4)) returning id", [userId, rw, o.credits ?? 3, o.hours ?? 24]))[0].id as string;
  };
  return { admin, q, ok, cat, tg, lic, category, tag, license, body, create, addVersion, approve, provenance, publish, publishNew, purchase, unlock, snapshot };
}
