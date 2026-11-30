import test from "node:test";
import assert from "node:assert/strict";
import { createTestDb, MIGRATIONS, SUPPORTED_PG_MAJOR } from "./helpers.js";
import { runMigrations } from "../src/migrate.js";
import { fixtures } from "./fixtures.js";

let db: Awaited<ReturnType<typeof createTestDb>>;
let fx: ReturnType<typeof fixtures>;
test.before(async () => { db = await createTestDb(); await runMigrations(db.pool, MIGRATIONS); fx = fixtures(db.pool); });
test.after(async () => { await db.drop(); });
const q = (s: string, p: unknown[] = []) => db.pool.query(s, p);
const fails = (s: string, p: unknown[] = [], re?: RegExp) => assert.rejects(q(s, p), re ?? /./);
const user = async () => (await q("insert into users(name,email,password_hash) values('u',$1,'h') returning id", [`u${Math.random()}@x.com`])).rows[0].id as string;
const res = async (o: { access?: string; price?: number; status?: string; variant?: string | null } = {}) => (await q(
  "insert into resources(slug,title,resource_type,access_type,price_minor,framework,styling,status,lemon_variant_id) values($1,'t','component',$2,$3,'react','tailwind',$4,$5) returning id",
  [`r-${Math.random().toString(36).slice(2)}`, o.access ?? "free", o.price ?? 0, o.status ?? "draft", o.variant ?? null])).rows[0].id as string;

test("the supported PostgreSQL major version is in use", async () => {
  assert.equal(Math.floor(Number((await q("show server_version_num")).rows[0].server_version_num) / 10000), SUPPORTED_PG_MAJOR);
});
test("the schema creates all expected tables", async () => {
  const n = (await q("select count(*)::int n from information_schema.tables where table_schema='public' and table_name <> 'schema_migrations'")).rows[0].n;
  assert.equal(n, 30);
});
test("resource rules: paid needs a price, free has no price, priced publish needs a variant, slugs are clean", async () => {
  await fails("insert into resources(slug,title,resource_type,access_type,price_minor,framework,styling) values('a','t','component','paid',0,'r','t')", [], /paid_needs_price/);
  await fails("insert into resources(slug,title,resource_type,access_type,price_minor,framework,styling) values('b','t','component','free',500,'r','t')", [], /free_has_no_price/);
  await fails("insert into resources(slug,title,resource_type,access_type,price_minor,framework,styling) values('Bad Slug','t','component','free',0,'r','t')");
  const admin = await fx.user("admin"), cat = await fx.category(), lic = await fx.license();
  const r = await fx.resource({ access: "paid", price: 900 }); await fx.publishVersion(await fx.version(r, admin, lic), admin);
  const go = (variant: string | null) => q("update resources set status='published', published_at=now(), category_id=$2, license_id=$3, lemon_variant_id=$4 where id=$1", [r, cat, lic, variant]);
  await fails("update resources set status='published', published_at=now(), category_id=$2, license_id=$3 where id=$1", [r, cat, lic], /priced_publish_needs_variant/);
  await go("111"); // with a variant the same publish succeeds
  const r2 = await fx.resource({ access: "paid", price: 900 }); await fx.publishVersion(await fx.version(r2, admin, lic), admin);
  await fails("update resources set lemon_variant_id='111' where id=$1", [r2], /resources_variant/); // one variant, one resource
});
test("resource versions: unique per resource, and EVERY column is immutable", async () => {
  const admin = await user(), other = await user(), r = await res(), r2 = await res(), lic = await fx.license();
  const ins = "insert into resource_versions(resource_id,version,package_storage_key,file_size,checksum_sha256,created_by,license_id) values($1,$2,$3,10,'c',$4,$5) returning id";
  const v = (await q(ins, [r, "1.0.0", "k", admin, lic])).rows[0].id;
  await fails(ins, [r, "1.0.0", "k2", admin, lic], /resource_versions_resource_id_version_key/);
  await fails(ins, [r, "one", "k3", admin, lic]);
  await fails("insert into resource_versions(resource_id,version,package_storage_key,file_size,checksum_sha256,created_by) values($1,'9.9.9','k',1,'c',$2)", [r, admin], /version_has_license/);
  const attempts: Record<string, [string, unknown[]]> = {
    version: ["version='1.0.1'", []], package_storage_key: ["package_storage_key='other'", []], manifest_storage_key: ["manifest_storage_key='m'", []],
    manifest: ["manifest='{\"a\":1}'", []], checksum: ["checksum_sha256='x'", []], file_size: ["file_size=999", []], release_notes: ["release_notes='edited'", []],
    created_by: ["created_by=$2", [other]], created_at: ["created_at = now() - interval '1 day'", []], resource_id: ["resource_id=$2", [r2]],
  };
  for (const [col, [set, extra]] of Object.entries(attempts)) await fails(`update resource_versions set ${set} where id=$1`, [v, ...extra], /immutable/);
  await fails("update resource_versions set version=version where id=$1", [v], /immutable/); // even a no-op update is refused
  await fails("delete from resource_versions where id=$1", [v], /immutable/);
  await fails("truncate resource_versions, resource_provenance, resource_provenance_amendments, downloads, version_states, upload_attempts", [], /immutable/);
  const row = (await q("select version, package_storage_key, file_size, release_notes from resource_versions where id=$1", [v])).rows[0];
  assert.deepEqual(row, { version: "1.0.0", package_storage_key: "k", file_size: "10", release_notes: "" }); // nothing changed
  await q(ins, [r, "1.0.1", "k4", admin, lic]); // the supported way to change a release
});
test("updated_at is maintained by database triggers on every mutable table", async () => {
  const u = await user(), r = await res(), o = (await q("insert into orders(provider_order_id,status,currency,amount_minor) values('ua','pending','USD',1) returning id")).rows[0].id;
  for (const [table, id, set] of [["users", u, "name='changed'"], ["resources", r, "title='changed'"], ["orders", o, "status='paid'"]] as const) {
    const before = (await q(`select updated_at from ${table} where id=$1`, [id])).rows[0].updated_at as Date;
    await new Promise((x) => setTimeout(x, 15));
    await q(`update ${table} set ${set} where id=$1`, [id]);
    const after = (await q(`select updated_at from ${table} where id=$1`, [id])).rows[0].updated_at as Date;
    assert.ok(after > before, `${table}.updated_at did not advance`);
  }
});
test("webhook idempotency: the provider event id is the identity; the body hash is audit data only", async () => {
  const ins = "insert into payment_events(provider_event_id,payload_sha256,event_name,payload) values($1,$2,'order_created','{}') on conflict (provider, provider_event_id) do nothing";
  assert.equal((await q(ins, ["evt_1", "hash-a"])).rowCount, 1);
  assert.equal((await q(ins, ["evt_1", "hash-b"])).rowCount, 0); // same event id, different body bytes: still a duplicate
  assert.equal((await q(ins, ["evt_2", "hash-a"])).rowCount, 1); // same body hash, different event: a different event
  await q("insert into orders(provider_order_id,status,currency,amount_minor) values('dup','paid','USD',100)");
  await fails("insert into orders(provider_order_id,status,currency,amount_minor) values('dup','paid','USD',100)", [], /orders_provider_provider_order_id_key/);
  await fails("insert into orders(provider_order_id,status,currency,amount_minor) values('x','chargeback','USD',100)");
});
test("atomic claim: 20 parallel ad claims on one session yield exactly one winner", async () => {
  const u = await user(), s = (await q("insert into ad_sessions(user_id,provider,expires_at) values($1,'mock', now() + interval '5 minutes') returning id", [u])).rows[0].id;
  const sql = "update ad_sessions set claimed=true, claimed_at=now() where id=$1 and user_id=$2 and claimed=false and expires_at > now()";
  const rs = await Promise.all(Array.from({ length: 20 }, () => q(sql, [s, u])));
  assert.equal(rs.filter((r) => r.rowCount === 1).length, 1);
  const e = (await q("insert into ad_sessions(user_id,provider,expires_at) values($1,'mock', now() - interval '1 second') returning id", [u])).rows[0].id;
  assert.equal((await q(sql, [e, u])).rowCount, 0); // expired sessions can't be claimed
});
test("atomic credit spend: 1 credit and 20 parallel spends yield exactly one success", async () => {
  const u = await user(), s = (await q("insert into ad_sessions(user_id,provider,expires_at) values($1,'mock', now() + interval '5 minutes') returning id", [u])).rows[0].id;
  const rw = (await q("insert into ad_rewards(user_id,ad_session_id,provider) values($1,$2,'mock') returning id", [u, s])).rows[0].id;
  const e = (await q("insert into entitlements(user_id,source,scope,ad_reward_id,download_credits,expires_at) values($1,'ad_unlock','all_premium',$2,1, now() + interval '24 hours') returning id", [u, rw])).rows[0].id;
  const sql = "update entitlements set download_credits = download_credits - 1 where id=$1 and status='active' and download_credits > 0 and expires_at > now()";
  const rs = await Promise.all(Array.from({ length: 20 }, () => q(sql, [e])));
  assert.equal(rs.filter((r) => r.rowCount === 1).length, 1);
  assert.equal((await q("select download_credits c from entitlements where id=$1", [e])).rows[0].c, 0);
  await fails("update entitlements set download_credits = -1 where id=$1", [e]); // credits can never go negative
});
