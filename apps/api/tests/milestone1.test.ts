import test from "node:test";
import assert from "node:assert/strict";
import { startTestApp } from "./helpers.js";
import { kit } from "./kit.js";

let t: Awaited<ReturnType<typeof startTestApp>>, k: Awaited<ReturnType<typeof kit>>;
test.before(async () => { t = await startTestApp(); k = await kit(t); });
test.after(async () => { await t.close(); });
const A = "/api/admin", paidBody = { accessType: "paid", priceMinor: 900 };
let ids = 100; const lemon = () => ({ lemonProductId: String(++ids), lemonVariantId: String(++ids) });

test("access: an old permanent purchase and a live premium unlock survive 100 newer ad entitlements", async () => {
  const u = await t.signup(), owned = await k.publishNew({ title: "Owned Old", ...paidBody, ...lemon() }), prem = await k.publishNew({ title: "Premium Live", resourceType: "effect", accessType: "premium" });
  await k.purchase(u.id, owned.id); // created first, so it is the oldest entitlement
  const live = await k.unlock(u.id, { credits: 3 }); await t.pool.query("update entitlements set created_at = now() + interval '1 second' where id=$1", [live]);
  await t.pool.query("insert into ad_sessions(user_id,provider,expires_at) select $1,'mock',now()+interval '5 minutes' from generate_series(1,100)", [u.id]);
  await t.pool.query("insert into ad_rewards(user_id,ad_session_id,provider) select user_id,id,'mock' from ad_sessions where user_id=$1 and id not in (select ad_session_id from ad_rewards)", [u.id]);
  await t.pool.query(`insert into entitlements(user_id,source,scope,ad_reward_id,download_credits,expires_at,created_at)
    select $1,'ad_unlock','all_premium',r.id,0, now() - interval '1 day', now() + (row_number() over ())::int * interval '1 second' + interval '2 seconds' from ad_rewards r where r.user_id=$1 and r.id not in (select ad_reward_id from entitlements where ad_reward_id is not null)`, [u.id]);
  assert.ok((await t.pool.query("select count(*)::int n from entitlements where user_id=$1", [u.id])).rows[0].n >= 102);
  assert.equal((await u.get(`/api/resources/${owned.slug}`)).j.access.state, "purchased");
  const p = (await u.get(`/api/resources/${prem.slug}`)).j.access; assert.equal(p.state, "premium_unlocked"); assert.equal(p.creditsLeft, 3);
  const other = await t.signup(); await t.pool.query("insert into ad_sessions(user_id,provider,expires_at) select $1,'mock',now()+interval '5 minutes' from generate_series(1,3)", [other.id]); // sanity: a different user is unaffected
  assert.equal((await other.get(`/api/resources/${owned.slug}`)).j.access.state, "purchase_required");
});
test("expired premium is still reported as expired when many older unlocks exist", async () => {
  const u = await t.signup(), prem = await k.publishNew({ title: "Premium Expired", resourceType: "effect", accessType: "premium" });
  for (let i = 0; i < 60; i++) { const e = await k.unlock(u.id, { credits: 1 }); await t.pool.query("update entitlements set expires_at = now() - make_interval(hours => $2) where id=$1", [e, i + 1]); }
  const a = (await u.get(`/api/resources/${prem.slug}`)).j.access; assert.equal(a.state, "premium_expired"); assert.ok(new Date(a.expiredAt).getTime() > Date.now() - 2 * 3600_000); // the most recent expiry, not an arbitrary one
});
test("license policy: a version whose license differs from the resource's advertised license cannot be published silently", async () => {
  const lic2 = await k.license("policy-2", { bodyMarkdown: "A second license whose terms differ from the first one." });
  const r = await k.create({ title: "License Policy" }), v1 = await k.addVersion(r.id, "1.0.0"); await k.approve(v1);
  await k.ok(k.publish(r.id, v1), 200); // same license as the resource: fine
  const v2 = await k.addVersion(r.id, "2.0.0", "component", lic2); await k.approve(v2);
  const blocked = await k.admin.post(`${A}/resources/${r.id}/publish`, { versionId: v2 }); assert.equal(blocked.status, 422);
  assert.ok(blocked.j.error.details.some((d: any) => d.path === "license_consistency"));
  assert.equal((await t.pool.query("select license_id from resources where id=$1", [r.id])).rows[0].license_id, k.lic); // the advertised license did not change
  assert.equal((await t.client().get(`/api/resources/${r.slug}`)).j.resource.license.version, "base");
  const ok = await k.admin.post(`${A}/resources/${r.id}/publish`, { versionId: v2, acceptLicenseChange: true }); assert.equal(ok.status, 200);
  assert.equal((await t.pool.query("select license_id from resources where id=$1", [r.id])).rows[0].license_id, lic2);
  const log = (await t.pool.query("select before, after from admin_audit_logs where action='resource.publish' and entity_id=$1 order by id desc limit 1", [r.id])).rows[0];
  assert.equal(log.before.licenseId, k.lic); assert.equal(log.after.licenseId, lic2); // the change is recorded with both values
  assert.equal((await t.client().get(`/api/resources/${r.slug}`)).j.resource.license.version, "policy-2");
  const c = await k.admin.get(`${A}/resources/${r.id}/publish-check?versionId=${v1}`); assert.ok(c.j.items.find((i: any) => i.key === "license_consistency"));
  // the first version of a new resource must also match unless confirmed
  const r2 = await k.create({ title: "License First" }), w = await k.addVersion(r2.id, "1.0.0", "component", lic2); await k.approve(w);
  assert.equal((await k.admin.post(`${A}/resources/${r2.id}/publish`, { versionId: w })).status, 422);
  await k.ok(k.admin.post(`${A}/resources/${r2.id}/publish`, { versionId: w, acceptLicenseChange: true }), 200);
});
test("publishing races: concurrent edits cannot slip past the checks, and two publishes produce exactly one", async () => {
  for (let i = 0; i < 12; i++) {
    const r = await k.create({ title: `Race ${i}` }), v = await k.addVersion(r.id); await k.approve(v);
    const [pub, edit] = await Promise.all([k.admin.post(`${A}/resources/${r.id}/publish`, { versionId: v }), k.admin.patch(`${A}/resources/${r.id}`, { categoryId: null })]);
    assert.ok([200, 422].includes(pub.status), `publish returned ${pub.status}: ${JSON.stringify(pub.j)}`); // a clean answer, never a leaked constraint error
    assert.ok([200, 400, 409].includes(edit.status));
    const row = (await t.pool.query("select status, category_id from resources where id=$1", [r.id])).rows[0];
    if (row.status === "published") assert.ok(row.category_id, "a published resource must keep its category");
    if (pub.status === 200) assert.equal(row.status, "published"); else assert.equal(row.status, "draft");
  }
  const r = await k.create({ title: "Double Publish" }), v = await k.addVersion(r.id); await k.approve(v);
  const both = await Promise.all([k.publish(r.id, v), k.publish(r.id, v)]); assert.deepEqual(both.map((x) => x.status).sort(), [200, 409]);
  assert.equal((await t.pool.query("select count(*)::int n from admin_audit_logs where action='resource.publish' and entity_id=$1", [r.id])).rows[0].n, 1);
});
test("publishing re-checks inside the transaction: archive during publish never yields a published archived resource", async () => {
  for (let i = 0; i < 8; i++) {
    const r = await k.create({ title: `Archive Race ${i}` }), v = await k.addVersion(r.id); await k.approve(v);
    const [pub, arch] = await Promise.all([k.publish(r.id, v), k.admin.post(`${A}/resources/${r.id}/archive`)]);
    const row = (await t.pool.query("select status from resources where id=$1", [r.id])).rows[0];
    assert.ok(["published", "archived"].includes(row.status)); assert.ok([200, 409, 422].includes(pub.status), String(pub.status)); assert.ok([200, 409].includes(arch.status));
  }
});
