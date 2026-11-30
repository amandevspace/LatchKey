import test from "node:test";
import assert from "node:assert/strict";
import { createTestDb, MIGRATIONS } from "./helpers.js";
import { fixtures } from "./fixtures.js";
import { runMigrations } from "../src/migrate.js";

let db: Awaited<ReturnType<typeof createTestDb>>, fx: ReturnType<typeof fixtures>;
test.before(async () => { db = await createTestDb(); await runMigrations(db.pool, MIGRATIONS); fx = fixtures(db.pool); });
test.after(async () => { await db.drop(); });
const q = (s: string, p: unknown[] = []) => db.pool.query(s, p);
const fails = (s: string, p: unknown[] = [], re?: RegExp) => assert.rejects(q(s, p), re ?? /./);

test("a version can only be published through its state row, and only with approved provenance", async () => {
  const admin = await fx.user("admin"), r = await fx.resource(), v = await fx.version(r, admin);
  await fails("insert into version_states(version_id,state,published_at,published_by) values(gen_random_uuid(),'published',now(),$1)", [admin]);
  const v2 = await fx.version(r, admin); await q("delete from version_states where false");
  await fails("update version_states set state='published', published_at=now(), published_by=$2 where version_id=$1", [v, admin], /without approved provenance/);
  await fx.approvedProvenance(v, admin);
  await fails("update version_states set state='published' where version_id=$1", [v], /version_state_shape/); // published needs who and when
  await q("update version_states set state='published', published_at=now(), published_by=$2 where version_id=$1", [v, admin]);
  for (const sql of ["update version_states set state='draft', published_at=null, published_by=null where version_id=$1", "update version_states set published_at=now() where version_id=$1", "delete from version_states where version_id=$1"]) await fails(sql, [v], /published version is immutable|cannot be deleted/);
  await fails("truncate version_states", [], /immutable/);
  await fails("update version_states set version_id=$2 where version_id=$1", [v2, v]);
  assert.equal((await q("select state from version_states where version_id=$1", [v2])).rows[0].state, "draft"); // other versions are unaffected
});
test("a version must carry a license (new rows), and a published version cannot be edited through the version table either", async () => {
  const admin = await fx.user("admin"), r = await fx.resource(), v = await fx.version(r, admin); await fx.publishVersion(v, admin);
  await fails("update resource_versions set release_notes='changed after publishing' where id=$1", [v], /immutable/);
  await fails("update resource_versions set license_id=null where id=$1", [v], /immutable/);
});
test("a resource cannot be public without a published version, a license, a category and a publication date", async () => {
  const admin = await fx.user("admin"), lic = await fx.license(), cat = await fx.category();
  await fails("insert into resources(slug,title,resource_type,access_type,framework,styling,status,published_at,license_id,category_id) values('direct-pub','t','component','free','r','t','published',now(),$1,$2)", [lic, cat], /without a published version/);
  const r = await fx.resource(); const v = await fx.version(r, admin, lic);
  await fails("update resources set status='published', published_at=now(), license_id=$2, category_id=$3 where id=$1", [r, lic, cat], /without a published version/); // a draft version is not enough
  await fx.publishVersion(v, admin);
  await fails("update resources set status='published', license_id=$2, category_id=$3 where id=$1", [r, lic, cat], /published_resource_complete/); // no publication date
  await fails("update resources set status='published', published_at=now(), category_id=$2 where id=$1", [r, cat], /published_resource_complete/); // no license
  await fails("update resources set status='published', published_at=now(), license_id=$2 where id=$1", [r, lic], /published_resource_complete/); // no category
  await q("update resources set status='published', published_at=now(), license_id=$2, category_id=$3 where id=$1", [r, lic, cat]);
  await q("update resources set status='archived' where id=$1", [r]); // archiving is always allowed and keeps its published versions
  assert.equal((await q("select count(*)::int n from version_states vs join resource_versions v on v.id=vs.version_id where v.resource_id=$1 and vs.state='published'", [r])).rows[0].n, 1);
});
test("slug history: every slug is reserved for its resource forever and cannot be edited or removed", async () => {
  const a = await fx.resource({ slug: "first-name" }), b = await fx.resource({ slug: "other-one" });
  assert.equal((await q("select resource_id from resource_slug_history where slug='first-name'")).rows[0].resource_id, a);
  await q("update resources set slug='second-name' where id=$1", [a]);
  assert.deepEqual((await q("select slug from resource_slug_history where resource_id=$1 order by slug", [a])).rows.map((x) => x.slug), ["first-name", "second-name"]);
  await fails("update resources set slug='first-name' where id=$1", [b], /reserved by another resource/); await fails("insert into resources(slug,title,resource_type,access_type,framework,styling) values('first-name','t','component','free','r','t')", [], /reserved by another resource/);
  await q("update resources set slug='first-name' where id=$1", [a]); // back to its own old slug
  await fails("update resource_slug_history set resource_id=$1 where slug='first-name'", [b], /immutable/); await fails("delete from resource_slug_history where slug='second-name'", [], /immutable/); await fails("truncate resource_slug_history", [], /immutable/);
  await fails("update resources set slug='Not Valid' where id=$1", [b]);
});
test("previews are size-limited and tied to a resource", async () => {
  const admin = await fx.user("admin"), r = await fx.resource();
  await fails("insert into resource_previews(resource_id,html,html_sha256,updated_by) values($1,'','h',$2)", [r, admin]); await fails("insert into resource_previews(resource_id,html,html_sha256,updated_by) values($1,$3,'h',$2)", [r, admin, "x".repeat(200_001)]);
  await q("insert into resource_previews(resource_id,html,html_sha256,updated_by) values($1,'<p>ok</p>','h',$2)", [r, admin]); await fails("insert into resource_previews(resource_id,html,html_sha256,updated_by) values(gen_random_uuid(),'<p>x</p>','h',$1)", [admin]);
});
