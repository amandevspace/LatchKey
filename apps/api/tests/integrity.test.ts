import test from "node:test";
import assert from "node:assert/strict";
import { createTestDb, MIGRATIONS } from "./helpers.js";
import { runMigrations } from "../src/migrate.js";

let db: Awaited<ReturnType<typeof createTestDb>>; let n = 0;
test.before(async () => { db = await createTestDb(); await runMigrations(db.pool, MIGRATIONS); });
test.after(async () => { await db.drop(); });
const q = (s: string, p: unknown[] = []) => db.pool.query(s, p);
const fails = (s: string, p: unknown[] = [], re?: RegExp) => assert.rejects(q(s, p), re ?? /./);
const one = async (s: string, p: unknown[] = []) => (await q(s, p)).rows[0].id as string;
const user = (role = "user") => one("insert into users(name,email,password_hash,role) values('u',$1,'h',$2) returning id", [`i${++n}@x.com`, role]);
const resource = (access = "free") => one("insert into resources(slug,title,resource_type,access_type,price_minor,framework,styling) values($1,'t','component',$2,case when $2='paid' then 900 else 0 end,'r','t') returning id", [`res-${++n}`, access]);
const license = (version = `v${++n}`, resale = false) => one("insert into licenses(license_type,version,title,body_markdown,allows_resale) values('commercial',$1,'Commercial','Terms for ' || $1,$2) returning id", [version, resale]);
const snapshot = (l: string) => one("select snapshot_license($1) id", [l]);
const order = (pid = `o${++n}`) => one("insert into orders(provider_order_id,status,currency,amount_minor) values($1,'paid','USD',100) returning id", [pid]);
const item = (o: string, r: string | null, snap: string | null, pid = `oi${++n}`) => one("insert into order_items(order_id,resource_id,provider_variant_id,provider_order_item_id,license_snapshot_id) values($1,$2,'v',$3,$4) returning id", [o, r, pid, snap]);
const reward = async (u: string) => { const s = await one("insert into ad_sessions(user_id,provider,expires_at) values($1,'m',now()+interval '5 min') returning id", [u]); return one("insert into ad_rewards(user_id,ad_session_id,provider) values($1,$2,'m') returning id", [u, s]); };
const buy = (u: string, r: string, oi: string, snap: string | null) => q("insert into entitlements(user_id,resource_id,source,scope,order_item_id,license_snapshot_id) values($1,$2,'purchase','resource',$3,$4)", [u, r, oi, snap]);

test("A. payment events require a provider event id, unique per provider, with an honest id source", async () => {
  await fails("insert into payment_events(provider_event_id,payload_sha256,event_name,payload) values(null,'h','order_created','{}')", [], /null value/);
  await q("insert into payment_events(provider_event_id,payload_sha256,event_name,payload,event_id_source) values('d1','h','order_created','{}','derived')");
  await fails("insert into payment_events(provider_event_id,payload_sha256,event_name,payload,event_id_source) values('d2','h','order_created','{}','guess')");
  await q("insert into payment_events(provider,provider_event_id,payload_sha256,event_name,payload) values('other','d1','h','x','{}')"); // uniqueness is per provider
  await fails("insert into payment_events(provider_event_id,payload_sha256,event_name,payload) values('d1','z','order_created','{}')", [], /payment_events_provider_event_id_key/);
});
test("B. order items carry the provider's item id; one order can hold several items; providers cannot be mixed", async () => {
  const [r1, r2, l] = [await resource(), await resource(), await license()], snap = await snapshot(l), o = await order();
  const a = await item(o, r1, snap, "li_1"), b = await item(o, r2, snap, "li_2"); assert.notEqual(a, b); // a bundle-style order with two items
  await fails("insert into order_items(order_id,resource_id,provider_variant_id,license_snapshot_id) values($1,$2,'v',$3)", [o, r1, snap], /provider_order_item_id/); // required
  await fails("insert into order_items(order_id,resource_id,provider_variant_id,provider_order_item_id,license_snapshot_id) values($1,$2,'v','li_1',$3)", [await order(), r1, snap], /order_items_provider_item_key/); // item ids are unique per provider
  await q("insert into order_items(order_id,resource_id,provider_variant_id,provider_order_item_id,license_snapshot_id) values($1,$2,'v','li_1',$3)", [o, r1, snap]).catch(() => {});
  await fails("insert into order_items(order_id,provider,resource_id,provider_variant_id,provider_order_item_id,license_snapshot_id) values($1,'paddle',$2,'v','p1',$3)", [o, r1, snap], /order_items_order_provider_fk/);
  await fails("insert into order_items(order_id,resource_id,provider_variant_id,provider_order_item_id) values($1,$2,'v','nolic')", [o, r1], /order_items_mapped_has_license/); // a mapped item must record its license
  await item(o, null, null, "unmapped_1"); // an unknown variant is recorded without a resource
});
test("C. licenses are immutable and each purchase keeps the exact terms it was sold under", async () => {
  const l1 = await license("1.0", false), s1 = await snapshot(l1);
  assert.equal(await snapshot(l1), s1); // idempotent
  const snap = (await q("select * from license_snapshots where id=$1", [s1])).rows[0];
  assert.equal(snap.license_version, "1.0"); assert.equal(snap.terms.resale, false); assert.match(snap.body_markdown, /Terms for 1\.0/); assert.equal(snap.body_sha256.length, 64);
  await fails("update licenses set body_markdown='x' where id=$1", [l1], /immutable/); await fails("update licenses set allows_resale=true where id=$1", [l1], /immutable/);
  await fails("delete from licenses where id=$1", [l1], /immutable/); await fails("truncate licenses cascade", [], /immutable/);
  await fails("update license_snapshots set body_markdown='x' where id=$1", [s1], /immutable/); await fails("delete from license_snapshots where id=$1", [s1], /immutable/);
  await assert.rejects(q("select snapshot_license(gen_random_uuid())"), /does not exist/);
  const u = await user(), r = await resource("paid"); await buy(u, r, await item(await order(), r, s1), s1);
  const l2 = await license("2.0", true), s2 = await snapshot(l2); assert.notEqual(s2, s1); // a later license is a new row and a new snapshot
  const owned = (await q("select s.license_version, s.terms from entitlements e join license_snapshots s on s.id = e.license_snapshot_id where e.user_id=$1", [u])).rows[0];
  assert.equal(owned.license_version, "1.0"); assert.equal(owned.terms.resale, false); // the buyer still holds the v1.0 terms
});
test("D. entitlement provenance is explicit; impossible combinations are rejected", async () => {
  const u = await user(), r = await resource("paid"), other = await resource("paid"), snap = await snapshot(await license()), snap2 = await snapshot(await license());
  const oi = await item(await order(), r, snap);
  await buy(u, r, oi, snap); // the valid purchase shape
  const adShape = "insert into entitlements(user_id,source,scope,ad_reward_id,download_credits,expires_at) values($1,'ad_unlock','all_premium',$2,3,now()+interval '1 day')";
  await q(adShape, [u, await reward(u)]); // the valid ad shape
  await fails("insert into entitlements(user_id,resource_id,source,scope,order_item_id,license_snapshot_id,ad_reward_id) values($1,$2,'purchase','resource',$3,$4,$5)", [u, r, await item(await order(), r, snap), snap, await reward(u)], /entitlement_shape/); // purchase + reward
  await fails("insert into entitlements(user_id,source,scope,order_item_id,ad_reward_id,download_credits,expires_at) values($1,'ad_unlock','all_premium',$2,$3,3,now()+interval '1 day')", [u, await item(await order(), r, snap), await reward(u)], /entitlement_shape/); // ad + order item
  await fails("insert into entitlements(user_id,source,scope,ad_reward_id,download_credits,expires_at,license_snapshot_id) values($1,'ad_unlock','all_premium',$2,3,now()+interval '1 day',$3)", [u, await reward(u), snap], /entitlement_shape/); // ad + snapshot
  await fails("insert into entitlements(user_id,source,scope,ad_reward_id,download_credits,expires_at) values($1,'ad_unlock','resource',$2,3,now()+interval '1 day')", [u, await reward(u)], /entitlement_shape/); // wrong scope
  await fails("insert into entitlements(user_id,resource_id,source,scope,order_item_id,license_snapshot_id) values($1,$2,'purchase','all_premium',$3,$4)", [u, r, await item(await order(), r, snap), snap], /entitlement_shape/);
  await fails("insert into entitlements(user_id,resource_id,source,scope,order_item_id) values($1,$2,'purchase','resource',$3)", [u, r, await item(await order(), r, snap)], /entitlement_shape/); // no snapshot
  await fails("insert into entitlements(user_id,resource_id,source,scope,order_item_id,license_snapshot_id) values($1,$2,'purchase','resource',$3,$4)", [u, other, await item(await order(), r, snap), snap], /entitlement_matches_order_item/); // order item is for a different resource
  await fails("insert into entitlements(user_id,resource_id,source,scope,order_item_id,license_snapshot_id) values($1,$2,'purchase','resource',$3,$4)", [u, r, await item(await order(), r, snap), snap2], /entitlement_matches_order_item/); // different license snapshot
  await fails("insert into entitlements(user_id,resource_id,source,scope,order_item_id,license_snapshot_id) values($1,$2,'purchase','resource',$3,$4)", [u, r, await item(await order(), null, null), snap], /entitlement_matches_order_item/); // an unmapped item can never back access
  await fails("insert into entitlements(user_id,resource_id,source,scope,order_item_id,license_snapshot_id,status) values($1,$2,'purchase','resource',$3,$4,'revoked')", [u, r, await item(await order(), r, snap), snap], /entitlement_revocation/); // revoked needs revoked_at
  await fails("insert into entitlements(user_id,resource_id,source,scope,order_item_id,license_snapshot_id,revoked_at) values($1,$2,'purchase','resource',$3,$4,now())", [u, r, await item(await order(), r, snap), snap], /entitlement_revocation/);
  await fails("insert into entitlements(user_id,source,scope,ad_reward_id,download_credits,expires_at) values($1,'ad_unlock','everything',$2,3,now()+interval '1 day')", [u, await reward(u)]);
});
test("G. provenance lifecycle: draft -> reviewed -> approved, approved is immutable, corrections are amendments", async () => {
  const admin = await user("admin"), r = await resource(), lic = await license(), mk = async () => one("insert into resource_versions(resource_id,version,package_storage_key,file_size,checksum_sha256,created_by,license_id) values($1,$2,'k',1,'c',$3,$4) returning id", [r, `1.${++n}.0`, admin, lic]);
  const checklist = JSON.stringify(Object.fromEntries(["rights", "ai_output_reviewed", "substantially_refined_and_tested", "no_third_party_template_copied", "third_party_assets_documented", "redistribution_rights_compatible", "license_present", "third_party_assets_file_present"].map((k) => [k, true])));
  const newProv = async (v: string) => one("insert into resource_provenance(version_id,origin,human_reviewed,human_refined,third_party_license_verified,checklist,created_by) values($1,'ai_assisted_original',true,true,true,$2,$3) returning id", [v, checklist, admin]);
  const p = await newProv(await mk());
  await q("update resource_provenance set origin='human_original' where id=$1", [p]); // drafts are editable
  await fails("update resource_provenance set state='approved', reviewed_by=$2, reviewed_at=now(), approved_by=$2, approved_at=now() where id=$1", [p, admin], /invalid provenance transition/); // cannot skip review
  await fails("update resource_provenance set state='reviewed' where id=$1", [p], /provenance_state_shape/); // reviewer is required
  await q("update resource_provenance set state='reviewed', reviewed_by=$2, reviewed_at=now() where id=$1", [p, admin]);
  await fails("update resource_provenance set origin='ai_assisted_original' where id=$1", [p], /only draft provenance can be edited/);
  await fails("update resource_provenance set state='approved', approved_by=$2, approved_at=now(), human_refined=false where id=$1", [p, admin], /cannot change during a state transition/);
  await q("update resource_provenance set state='draft', reviewed_by=null, reviewed_at=null where id=$1", [p]); // send back for edits
  await q("update resource_provenance set state='reviewed', reviewed_by=$2, reviewed_at=now() where id=$1", [p, admin]);
  await q("update resource_provenance set state='approved', approved_by=$2, approved_at=now() where id=$1", [p, admin]);
  for (const set of ["origin='human_original'", "human_reviewed=false", "human_refined=false", "third_party_license_verified=false", "checklist='{}'", "third_party_assets='[{\"a\":1}]'", "state='draft'", "approved_by=null", "approved_at=now()", "version_id=gen_random_uuid()"])
    await fails(`update resource_provenance set ${set} where id=$1`, [p], /immutable|provenance|violates/);
  await fails("delete from resource_provenance where id=$1", [p], /cannot be deleted/);
  // approval requires every checklist item and every human confirmation
  const weak = await one("insert into resource_provenance(version_id,origin,human_reviewed,human_refined,third_party_license_verified,checklist,created_by) values($1,'ai_assisted_original',true,true,true,$2,$3) returning id", [await mk(), JSON.stringify({ rights: true }), admin]);
  await q("update resource_provenance set state='reviewed', reviewed_by=$2, reviewed_at=now() where id=$1", [weak, admin]);
  await fails("update resource_provenance set state='approved', approved_by=$2, approved_at=now() where id=$1", [weak, admin], /provenance_approval_requirements/);
  const unrefined = await one("insert into resource_provenance(version_id,origin,human_reviewed,human_refined,third_party_license_verified,checklist,created_by) values($1,'ai_assisted_original',true,false,true,$2,$3) returning id", [await mk(), checklist, admin]);
  await q("update resource_provenance set state='reviewed', reviewed_by=$2, reviewed_at=now() where id=$1", [unrefined, admin]);
  await fails("update resource_provenance set state='approved', approved_by=$2, approved_at=now() where id=$1", [unrefined, admin], /provenance_approval_requirements/); // AI output that no human refined cannot be approved
  // amendments: append-only, reason required
  await fails("insert into resource_provenance_amendments(provenance_id,amended_by,reason,changes) values($1,$2,'short','{}')", [p, admin]);
  const am = await one("insert into resource_provenance_amendments(provenance_id,amended_by,reason,changes) values($1,$2,'Corrected the asset list','{\"third_party_assets\":[]}') returning id", [p, admin]);
  await fails("update resource_provenance_amendments set reason='rewritten history' where id=$1", [am], /immutable/); await fails("delete from resource_provenance_amendments where id=$1", [am], /immutable/);
  // audit log rows are append-only
  const a = await one("insert into admin_audit_logs(admin_id,action,entity_type,entity_id) values($1,'x','y','z') returning id::text id", [admin]);
  await fails("update admin_audit_logs set action='edited' where id=$1::bigint", [a], /immutable/); await fails("delete from admin_audit_logs where id=$1::bigint", [a], /immutable/); await fails("truncate admin_audit_logs", [], /immutable/);
});
