import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { startTestApp } from "./helpers.js";
import { kit } from "./kit.js";

let t: Awaited<ReturnType<typeof startTestApp>>, k: Awaited<ReturnType<typeof kit>>;
const R: Record<string, { id: string; slug: string; versionId: string }> = {}; let n = 200; const lemon = () => ({ lemonProductId: String(++n), lemonVariantId: String(++n) });
test.before(async () => {
  t = await startTestApp(); k = await kit(t);
  R.free = await k.publishNew({ title: "Dl Free" }); R.paid = await k.publishNew({ title: "Dl Paid", accessType: "paid", priceMinor: 900, ...lemon() });
  R.prem = await k.publishNew({ title: "Dl Premium", resourceType: "effect", accessType: "premium" }); R.prem2 = await k.publishNew({ title: "Dl Premium Two", resourceType: "effect", accessType: "premium" });
});
test.after(async () => { await t.close(); });
const dl = (c: any, slug: string, body: unknown = {}, headers: Record<string, string> = {}) => c.post(`/api/resources/${slug}/download`, body, headers);
const q = (sql: string, p: unknown[] = []) => t.pool.query(sql, p).then((r) => r.rows);
const credits = async (uid: string) => (await q("select coalesce(sum(download_credits),0)::int n from entitlements where user_id=$1 and source='ad_unlock'", [uid]))[0].n as number;
const dlCount = async (uid: string) => (await q("select count(*)::int n from downloads where user_id=$1", [uid]))[0].n as number;
const spyPresign = () => { const orig = t.storage.presignGet.bind(t.storage); const c = { n: 0 }; (t.storage as any).presignGet = (...a: any[]) => { c.n++; return (orig as any)(...a); }; return { c, restore: () => { (t.storage as any).presignGet = orig; } }; };

test("guests get 401; unknown, draft and unpublished-version cases never produce a download", async () => {
  assert.equal((await dl(t.client(), R.free.slug)).status, 401);
  const u = await t.signup(); assert.equal((await dl(u, "does-not-exist")).status, 404); assert.equal((await dl(u, "Bad Slug")).status, 404);
  const draft = await k.create({ title: "Dl Draft" }); await k.addVersion(draft.id); assert.equal((await dl(u, draft.slug)).status, 404); assert.equal((await dl(k.admin, draft.slug)).status, 404); // no published version either
  const dv = await k.addVersion(R.free.id, "9.0.0"); // uploaded but unpublished
  assert.equal((await dl(u, R.free.slug, { versionId: dv })).status, 404);
  assert.equal((await dl(u, R.free.slug)).j.download.version, "1.0.0"); // the default is the latest PUBLISHED version
});
test("free: a signed URL that downloads exactly the stored package, with a record and a license snapshot", async () => {
  const u = await t.signup(), r = await dl(u, R.free.slug); assert.equal(r.status, 200); assert.equal(r.headers.get("cache-control"), "no-store");
  const d = r.j.download; assert.equal(d.accessReason, "free"); assert.equal(d.creditSpent, false); assert.equal(d.filename, `${R.free.slug}-1.0.0.zip`);
  assert.ok(Math.abs(new Date(d.expiresAt).getTime() - Date.now() - 60_000) < 5000); // about 60 seconds
  const file = await fetch(t.base + d.url); assert.equal(file.status, 200); const bytes = Buffer.from(await file.arrayBuffer());
  assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), (await q("select checksum_sha256 from resource_versions where id=$1", [R.free.versionId]))[0].checksum_sha256);
  assert.match(file.headers.get("content-disposition")!, /attachment; filename=".*\.zip"/);
  const row = (await q("select * from downloads where user_id=$1", [u.id]))[0]; assert.equal(row.access_reason, "free"); assert.equal(row.version_id, R.free.versionId); assert.ok(row.license_snapshot_id); assert.equal(row.entitlement_id, null);
  assert.equal((await fetch(t.base + d.url.slice(0, -3) + "abc")).status, 403); // tampered link
  assert.equal((await fetch(t.base + (await t.storage.presignGet("x/y.zip", { expiresSeconds: -1 })).url)).status, 403); // expired link
});
test("the client cannot influence authorization: extra fields are refused, nothing is read from query or headers", async () => {
  const u = await t.signup(), spy = spyPresign();
  for (const body of [{ accessType: "free" }, { entitlementId: crypto.randomUUID() }, { priceMinor: 0 }, { credits: 99 }, { expiresAt: "2099-01-01" }, { isAdmin: true }]) assert.equal((await dl(u, R.paid.slug, body)).status, 400, JSON.stringify(body));
  const sneaky = await u.req("POST", `/api/resources/${R.paid.slug}/download?access=free&entitlement=1&admin=true`, {}, { "X-Access-Type": "free", "X-Admin": "true", "X-Entitlement-Id": "x" });
  assert.equal(sneaky.status, 403); assert.equal(spy.c.n, 0); assert.ok(!JSON.stringify(sneaky.j).includes("url")); spy.restore(); // a signed URL is created only after authorization
});
test("paid: denied without a purchase (and recorded), allowed with one, snapshot carried, archived buyers keep access", async () => {
  const u = await t.signup(), spy = spyPresign(), denied = await dl(u, R.paid.slug);
  assert.equal(denied.status, 403); assert.equal(denied.j.error.code, "FORBIDDEN"); assert.equal(spy.c.n, 0);
  assert.equal((await q("select reason from download_denials where user_id=$1", [u.id]))[0].reason, "purchase_required"); assert.equal(await dlCount(u.id), 0);
  const ent = await k.purchase(u.id, R.paid.id), ok = await dl(u, R.paid.slug); assert.equal(ok.status, 200); assert.equal(spy.c.n, 1); spy.restore();
  const row = (await q("select d.*, e.license_snapshot_id es from downloads d join entitlements e on e.id=d.entitlement_id where d.user_id=$1", [u.id]))[0]; assert.equal(row.entitlement_id, ent); assert.equal(row.license_snapshot_id, row.es); assert.equal(row.access_reason, "purchase");
  await t.pool.query("update entitlements set status='revoked', revoked_at=now() where id=$1", [ent]); assert.equal((await dl(u, R.paid.slug)).status, 403); // refunded or revoked
  const a = await k.publishNew({ title: "Dl Archived", accessType: "paid", priceMinor: 900, ...lemon() }), buyer = await t.signup(), other = await t.signup(); await k.purchase(buyer.id, a.id); await k.ok(k.admin.post(`/api/admin/resources/${a.id}/archive`), 200);
  assert.equal((await dl(buyer, a.slug)).status, 200); assert.equal((await dl(other, a.slug)).status, 404); assert.equal((await dl(t.client(), a.slug)).status, 401);
});
test("versions: owners can fetch any published version; a newer version never changes an older one", async () => {
  const p = await k.publishNew({ title: "Dl Versions", accessType: "paid", priceMinor: 900, ...lemon() }), buyer = await t.signup(); await k.purchase(buyer.id, p.id);
  const before = (await q("select package_storage_key, checksum_sha256, manifest, validation_report, license_id from resource_versions where id=$1", [p.versionId]))[0];
  const v2 = await k.addVersion(p.id, "2.0.0"); await k.approve(v2); await k.ok(k.publish(p.id, v2), 200);
  assert.equal(JSON.stringify((await q("select package_storage_key, checksum_sha256, manifest, validation_report, license_id from resource_versions where id=$1", [p.versionId]))[0]), JSON.stringify(before));
  assert.equal((await dl(buyer, p.slug)).j.download.version, "2.0.0"); assert.equal((await dl(buyer, p.slug, { versionId: p.versionId })).j.download.version, "1.0.0");
  assert.equal((await dl(buyer, p.slug, { versionId: crypto.randomUUID() })).status, 404);
});
test("premium: locked, then each download spends one credit; the next is refused; expiry and revocation deny", async () => {
  const u = await t.signup(); assert.equal((await dl(u, R.prem.slug)).status, 403); assert.equal((await q("select reason from download_denials where user_id=$1", [u.id]))[0].reason, "premium_locked");
  const e = await k.unlock(u.id, { credits: 3 });
  for (let i = 2; i >= 0; i--) { const r = await dl(u, R.prem.slug); assert.equal(r.status, 200); assert.equal(r.j.download.creditSpent, true); assert.equal(r.j.download.creditsLeft, i); assert.equal(r.j.download.accessReason, "ad_unlock"); assert.equal(await credits(u.id), i); }
  const none = await dl(u, R.prem.slug); assert.equal(none.status, 403); assert.equal(none.j.error.code, "NO_PREMIUM_CREDITS"); assert.equal(await dlCount(u.id), 3);
  assert.equal((await dl(u, R.prem2.slug)).j.error.code, "NO_PREMIUM_CREDITS"); // credits are shared across premium resources
  await t.pool.query("update entitlements set download_credits=2, expires_at = now() - interval '1 minute' where id=$1", [e]); assert.equal((await dl(u, R.prem.slug)).status, 403); assert.equal(await credits(u.id), 2); // expired access does not spend
  await t.pool.query("update entitlements set expires_at = now() + interval '1 hour', status='revoked', revoked_at=now() where id=$1", [e]); assert.equal((await dl(u, R.prem.slug)).status, 403);
  assert.equal((await dl(u, R.paid.slug)).status, 403); // an unlock never opens paid resources
});
test("premium credits come from the soonest-expiring unlock first; an owned premium resource spends nothing", async () => {
  const u = await t.signup(), soon = await k.unlock(u.id, { credits: 1, hours: 1 }), late = await k.unlock(u.id, { credits: 2, hours: 24 });
  await dl(u, R.prem.slug); const left = async (id: string) => (await q("select download_credits c from entitlements where id=$1", [id]))[0].c; assert.equal(await left(soon), 0); assert.equal(await left(late), 2);
  await dl(u, R.prem.slug); await dl(u, R.prem.slug); assert.equal(await credits(u.id), 0); assert.equal((await dl(u, R.prem.slug)).status, 403);
  const owner = await t.signup(); await k.purchase(owner.id, R.prem.id); await k.unlock(owner.id, { credits: 1 }); const r = await dl(owner, R.prem.slug);
  assert.equal(r.status, 200); assert.equal(r.j.download.accessReason, "purchase"); assert.equal(r.j.download.creditSpent, false); assert.equal(await credits(owner.id), 1);
});
test("CONCURRENCY: 20 simultaneous downloads with one credit succeed exactly once; with 3 credits, exactly 3", async () => {
  const u = await t.signup(); await k.unlock(u.id, { credits: 1 });
  const rs = await Promise.all(Array.from({ length: 20 }, () => dl(u, R.prem.slug))); assert.equal(rs.filter((r) => r.status === 200).length, 1);
  assert.equal(rs.filter((r) => r.status === 403 && r.j.error.code === "NO_PREMIUM_CREDITS").length, 19); assert.equal(await credits(u.id), 0); assert.equal(await dlCount(u.id), 1);
  const v = await t.signup(); await k.unlock(v.id, { credits: 3 }); const two = await Promise.all(Array.from({ length: 10 }, () => dl(v, R.prem2.slug)));
  assert.equal(two.filter((r) => r.status === 200).length, 3); assert.equal(await credits(v.id), 0); assert.equal(await dlCount(v.id), 3);
  const w = await t.signup(); await k.unlock(w.id, { credits: 1, hours: 1 }); await k.unlock(w.id, { credits: 1, hours: 24 }); // two unlocks, two credits, many requests
  const mix = await Promise.all(Array.from({ length: 12 }, () => dl(w, R.prem.slug))); assert.equal(mix.filter((r) => r.status === 200).length, 2); assert.equal(await credits(w.id), 0);
  assert.ok((await q("select download_credits c from entitlements where user_id=$1", [w.id])).every((x) => x.c >= 0)); // never negative
});
test("retries are safe: the same Idempotency-Key returns a fresh link for the same authorization and spends nothing more", async () => {
  const u = await t.signup(); await k.unlock(u.id, { credits: 3 }); const key = "idem-key-" + crypto.randomUUID().slice(0, 8);
  const a = await dl(u, R.prem.slug, {}, { "Idempotency-Key": key }), b = await dl(u, R.prem.slug, {}, { "Idempotency-Key": key });
  assert.equal(a.status, 200); assert.equal(b.status, 200); assert.equal(a.j.download.reused, false); assert.equal(b.j.download.reused, true); assert.equal(await credits(u.id), 2); assert.equal(await dlCount(u.id), 1);
  assert.equal((await dl(u, R.prem2.slug, {}, { "Idempotency-Key": key })).status, 409); assert.equal((await dl(u, R.prem.slug, {}, { "Idempotency-Key": "x" })).status, 400);
  const v = await t.signup(); await k.unlock(v.id, { credits: 1 }); const key2 = "idem-par-" + crypto.randomUUID().slice(0, 8);
  const par = await Promise.all(Array.from({ length: 8 }, () => dl(v, R.prem.slug, {}, { "Idempotency-Key": key2 }))); // parallel retries with ONE credit
  assert.ok(par.every((r) => r.status === 200), JSON.stringify(par.map((r) => r.status))); assert.equal(await credits(v.id), 0); assert.equal(await dlCount(v.id), 1);
});
test("failures never cost a credit: signing errors roll back, storage outages and missing files are reported as unavailable", async () => {
  const u = await t.signup(); await k.unlock(u.id, { credits: 2 });
  const orig = t.storage.presignGet.bind(t.storage); (t.storage as any).presignGet = async () => { throw new Error("signing broke"); };
  const broke = await dl(u, R.prem.slug); (t.storage as any).presignGet = orig; assert.equal(broke.status, 500); assert.equal(await credits(u.id), 2); assert.equal(await dlCount(u.id), 0);
  const oe = t.storage.exists.bind(t.storage); (t.storage as any).exists = async () => { throw new Error("storage down"); };
  const out = await dl(u, R.prem.slug); (t.storage as any).exists = oe; assert.equal(out.status, 503); assert.equal(out.j.error.code, "STORAGE_UNAVAILABLE"); assert.equal(await credits(u.id), 2);
  const lost = await k.publishNew({ title: "Dl Missing File", resourceType: "effect", accessType: "premium" }); await t.storage.remove((await q("select package_storage_key k from resource_versions where id=$1", [lost.versionId]))[0].k);
  assert.equal((await dl(u, lost.slug)).status, 503); assert.equal(await credits(u.id), 2); assert.equal((await dl(u, R.prem.slug)).status, 200); assert.equal(await credits(u.id), 1); // and a healthy download still works afterwards
});
test("admins can download any published version without an entitlement; the record says so", async () => {
  const r = await dl(k.admin, R.paid.slug); assert.equal(r.status, 200); assert.equal(r.j.download.accessReason, "admin"); assert.equal(r.j.download.creditSpent, false);
  assert.equal((await q("select entitlement_id from downloads where user_id=$1 and access_reason='admin' limit 1", [k.admin.id]))[0].entitlement_id, null);
});
