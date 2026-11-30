import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { UPLOAD_DIR } from "../src/routes/admin.js";
import { cleanStaleUploads } from "../src/resources/versions.js";
import { startTestApp } from "./helpers.js";
import { kit } from "./kit.js";
import { CHECKLIST } from "./fixtures.js";
import { buildZip, goodPackage } from "./zip.js";

let t: Awaited<ReturnType<typeof startTestApp>>, k: Awaited<ReturnType<typeof kit>>;
test.before(async () => { t = await startTestApp(); k = await kit(t); });
test.after(async () => { await t.close(); });
const A = "/api/admin";
const keys = (r: any) => (r.j.error.details ?? []).map((d: any) => d.path).sort();

test("authorization: every admin endpoint is closed to guests and ordinary users; there is no DELETE anywhere", async () => {
  const u = await t.signup(), id = "00000000-0000-4000-8000-000000000000";
  const routes: [string, string][] = [["GET", "/resources"], ["POST", "/resources"], ["PATCH", `/resources/${id}`], ["POST", `/resources/${id}/publish`], ["POST", `/resources/${id}/archive`], ["PUT", `/resources/${id}/preview`],
    ["POST", `/resources/${id}/versions`], ["PUT", `/versions/${id}/provenance`], ["POST", `/versions/${id}/provenance/approve`], ["GET", "/categories"], ["POST", "/licenses"], ["GET", "/audit-logs"]];
  for (const [m, p] of routes) { assert.equal((await t.client().req(m, A + p, m === "GET" ? undefined : {})).status, 401, `${m} ${p} guest`); assert.equal((await u.req(m, A + p, m === "GET" ? undefined : {})).status, 403, `${m} ${p} user`); }
  for (const p of ["/resources/" + id, "/versions/" + id, "/licenses/" + id, "/categories/" + id, "/tags/" + id]) assert.equal((await k.admin.req("DELETE", A + p)).status, 404, `DELETE ${p}`);
});
test("create: strict validation, consistent pricing, https urls, unique generated slugs, audit row", async () => {
  const post = (o: Record<string, unknown>) => k.admin.post(A + "/resources", k.body(o));
  assert.equal((await post({ surprise: 1 })).status, 400); assert.equal((await post({ accessType: "free", priceMinor: 500 })).status, 400); assert.equal((await post({ accessType: "paid" })).status, 400);
  assert.equal((await post({ demoUrl: "http://insecure.example" })).status, 400); assert.equal((await post({ resourceType: "plugin" })).status, 400); assert.equal((await post({ slug: "Bad Slug" })).status, 400);
  assert.equal((await post({ categoryId: "00000000-0000-4000-8000-000000000000" })).status, 400); assert.equal((await post({ tagIds: ["00000000-0000-4000-8000-000000000000"] })).status, 400);
  const a = (await k.ok(post({ title: "Same Title" }))).resource, b = (await k.ok(post({ title: "Same Title" }))).resource;
  assert.equal(a.slug, "same-title"); assert.equal(b.slug, "same-title-2"); assert.equal(a.status, "draft");
  assert.equal((await post({ slug: "same-title" })).status, 409);
  const au = (await k.q("select * from admin_audit_logs where action='resource.create' and entity_id=$1", [a.id]))[0]; assert.equal(au.admin_id, k.admin.id); assert.ok(au.request_id);
});
test("update: drafts are editable, tags are replaced, structural fields lock after publishing, archived resources are frozen", async () => {
  const d = await k.create({ title: "Editable" }); const tag2 = await k.tag("second");
  await k.ok(k.admin.patch(`${A}/resources/${d.id}`, { accessType: "paid", priceMinor: 900, tagIds: [tag2], framework: "react", lemonProductId: "11", lemonVariantId: "22" }), 200);
  const got = (await k.ok(k.admin.get(`${A}/resources/${d.id}`), 200)).resource; assert.equal(got.accessType, "paid"); assert.deepEqual(got.tags.map((x: any) => x.slug), ["second"]);
  assert.equal((await k.admin.patch(`${A}/resources/${d.id}`, { unknown: 1 })).status, 400); assert.equal((await k.admin.patch(`${A}/resources/${d.id}`, { accessType: "free" })).status, 400); // free with a price
  const p = await k.publishNew({ title: "Locked After Publish", accessType: "paid", priceMinor: 900, lemonProductId: "31", lemonVariantId: "32" });
  for (const bad of [{ accessType: "premium" }, { priceMinor: 100 }, { framework: "vue" }, { licenseId: await k.license("other") }, { lemonVariantId: "99" }, { resourceType: "page" }]) {
    const r = await k.admin.patch(`${A}/resources/${p.id}`, bad); assert.equal(r.status, 409, JSON.stringify(bad)); assert.equal(r.j.error.code, "RESOURCE_LOCKED");
  }
  await k.ok(k.admin.patch(`${A}/resources/${p.id}`, { accessType: "paid", priceMinor: 900, shortDescription: "Marketing copy can change after publishing." , featured: true }), 200); // unchanged structural values and marketing edits are fine
  await k.ok(k.admin.post(`${A}/resources/${p.id}/archive`), 200);
  assert.equal((await k.admin.patch(`${A}/resources/${p.id}`, { shortDescription: "No edits while archived, please." })).status, 409);
});
test("publishing gate: the server lists exactly what is missing and refuses; nothing becomes public by existing", async () => {
  const bare = await k.ok(k.admin.post(A + "/resources", { title: "Bare Draft", resourceType: "component", accessType: "paid", priceMinor: 900 }));
  const rid = bare.resource.id, fake = "00000000-0000-4000-8000-000000000000", before = (await k.q("select count(*)::int n from admin_audit_logs where action='resource.publish'"))[0].n;
  const blocked = await k.admin.post(`${A}/resources/${rid}/publish`, { versionId: fake });
  assert.equal(blocked.status, 422); assert.equal(blocked.j.error.code, "PUBLISH_BLOCKED");
  for (const key of ["metadata", "pricing", "category", "tags", "package_version", "license", "storage_object", "manifest", "readme", "license_file", "third_party_assets", "validation", "provenance"]) assert.ok(keys(blocked).includes(key), `missing check: ${key}`);
  assert.equal((await t.client().get(`/api/resources/bare-draft`)).status, 404);
  const full = await k.ok(k.admin.get(`${A}/resources/${rid}/publish-check?versionId=${fake}`), 200); assert.equal(full.ok, false); assert.ok(full.items.length >= 14);
  // fix things one at a time; the list of blockers shrinks and nothing publishes until it is empty
  await k.ok(k.admin.patch(`${A}/resources/${rid}`, { shortDescription: "Now with a proper short description.", longDescription: "Now with a proper long description for the page.", categoryId: k.cat, tagIds: [k.tg], licenseId: k.lic, lemonProductId: "41", lemonVariantId: "42" }), 200);
  const v = await k.addVersion(rid);
  let r = await k.admin.post(`${A}/resources/${rid}/publish`, { versionId: v }); assert.deepEqual(keys(r), ["provenance"]); // only provenance is left
  await k.ok(k.admin.put(`${A}/versions/${v}/provenance`, k.provenance), 200); r = await k.admin.post(`${A}/resources/${rid}/publish`, { versionId: v }); assert.deepEqual(keys(r), ["provenance"]); // a draft is not enough
  await k.ok(k.admin.post(`${A}/versions/${v}/provenance/review`), 200); assert.equal((await k.admin.post(`${A}/resources/${rid}/publish`, { versionId: v })).status, 422); // reviewed is not enough
  await k.ok(k.admin.post(`${A}/versions/${v}/provenance/approve`), 200);
  const key = (await k.q("select package_storage_key from resource_versions where id=$1", [v]))[0].package_storage_key; fs.renameSync(path.join(t.storageDir, key), path.join(t.storageDir, key + ".moved"));
  r = await k.admin.post(`${A}/resources/${rid}/publish`, { versionId: v }); assert.deepEqual(keys(r), ["storage_object"]); // the file itself must exist
  fs.renameSync(path.join(t.storageDir, key + ".moved"), path.join(t.storageDir, key));
  assert.equal((await k.q("select count(*)::int n from admin_audit_logs where action='resource.publish'"))[0].n, before); // blocked attempts are not logged as publishes
  const done = await k.ok(k.admin.post(`${A}/resources/${rid}/publish`, { versionId: v }), 200);
  assert.equal(done.resource.status, "published"); assert.equal(done.resource.versions[0].state, "published");
  assert.equal((await k.admin.post(`${A}/resources/${rid}/publish`, { versionId: v })).status, 409); // already published
  assert.equal((await t.client().get("/api/resources/bare-draft")).status, 200);
});
test("version upload: stored privately with a matching checksum; duplicates, bad packages and archived resources are refused; temp files never linger", async () => {
  const r = await k.create({ title: "Uploads" }); const before = fs.readdirSync(UPLOAD_DIR).length;
  const v = await k.addVersion(r.id); const row = (await k.q("select * from resource_versions where id=$1", [v]))[0];
  assert.equal(row.checksum_sha256, crypto.createHash("sha256").update(fs.readFileSync(path.join(t.storageDir, row.package_storage_key))).digest("hex"));
  assert.match(row.package_storage_key, /^resources\/.+\/1\.0\.0\/[0-9a-f]{64}\.zip$/); assert.equal(row.license_id, k.lic); assert.equal(row.validation_report.ok, true);
  assert.equal((await k.q("select state from version_states where version_id=$1", [v]))[0].state, "draft");
  const up = (fields: Record<string, string>, file?: Buffer, name?: string) => k.admin.upload(`${A}/resources/${r.id}/versions`, { licenseId: k.lic, releaseNotes: "", ...fields }, file, name);
  assert.equal((await up({ version: "1.0.0" }, goodPackage())).status, 409);
  const objects = fs.readdirSync(path.join(t.storageDir, "resources", r.id)).length;
  for (const [fields, file, name, re] of [[{ version: "1.1.0" }, buildZip([{ name: "x.txt", data: "no manifest" }]), undefined, /required/], [{ version: "1.1.0" }, goodPackage({ version: "9.9.9" }), undefined, /does not match/],
    [{ version: "1.1.0" }, Buffer.from("not a zip"), undefined, /ZIP signature/], [{ version: "1.1.0" }, goodPackage({ version: "1.1.0" }), "package.exe", /Attach the resource package/], [{ version: "1.1.0" }, undefined, undefined, /Attach the resource package/]] as const) {
    const x = await up(fields as any, file as any, name as any); assert.equal(x.status, 422, String(re)); assert.equal(x.j.error.code, "INVALID_PACKAGE"); assert.match(JSON.stringify(x.j), re);
  }
  assert.equal((await up({ version: "not-semver" }, goodPackage())).status, 400); assert.equal((await up({ version: "1.1.0", licenseId: "00000000-0000-4000-8000-000000000000" }, goodPackage({ version: "1.1.0" }))).status, 400);
  assert.equal(fs.readdirSync(path.join(t.storageDir, "resources", r.id)).length, objects); // failed uploads stored nothing
  assert.equal(fs.readdirSync(UPLOAD_DIR).length, before); // and left no temporary files
  const race = await Promise.all([up({ version: "2.0.0" }, goodPackage({ version: "2.0.0" })), up({ version: "2.0.0" }, goodPackage({ version: "2.0.0" }))]);
  assert.deepEqual(race.map((x) => x.status).sort(), [201, 409]);
  const winner = (await k.q("select package_storage_key from resource_versions where resource_id=$1 and version='2.0.0'", [r.id]))[0].package_storage_key; assert.ok(fs.existsSync(path.join(t.storageDir, winner))); // the loser did not delete the winner's file
  assert.equal((await k.q("select count(*)::int n from resource_versions where resource_id=$1 and version='2.0.0'", [r.id]))[0].n, 1);
  await k.ok(k.admin.post(`${A}/resources/${r.id}/archive`), 200);
  assert.equal((await up({ version: "3.0.0" }, goodPackage({ version: "3.0.0" }))).status, 409);
  assert.equal(fs.readdirSync(UPLOAD_DIR).length, before);
});
test("stale temporary uploads are cleaned up", async () => {
  const old = path.join(UPLOAD_DIR, "stale-test.upload"), fresh = path.join(UPLOAD_DIR, "fresh-test.upload"); fs.writeFileSync(old, "x"); fs.writeFileSync(fresh, "x");
  const past = new Date(Date.now() - 2 * 3600_000); fs.utimesSync(old, past, past);
  await cleanStaleUploads(UPLOAD_DIR); assert.equal(fs.existsSync(old), false); assert.equal(fs.existsSync(fresh), true); fs.rmSync(fresh);
});
test("provenance lifecycle through the API: edits only in draft, approval needs everything, approved is corrected only by audited amendments", async () => {
  const r = await k.create({ title: "Provenance Flow" }), v = await k.addVersion(r.id), P = `${A}/versions/${v}/provenance`;
  assert.equal((await k.admin.post(P + "/review")).status, 404); // nothing to review yet
  await k.ok(k.admin.put(P, k.provenance), 200); await k.ok(k.admin.put(P, { ...k.provenance, origin: "human_original" }), 200); // drafts are editable
  await k.ok(k.admin.post(P + "/review"), 200);
  assert.equal((await k.admin.put(P, k.provenance)).status, 409); assert.equal((await k.admin.post(P + "/review")).status, 409); // reviewed is frozen
  await k.ok(k.admin.post(P + "/send-back"), 200); await k.ok(k.admin.put(P, { ...k.provenance, humanRefined: false }), 200); await k.ok(k.admin.post(P + "/review"), 200);
  const weak = await k.admin.post(P + "/approve"); assert.equal(weak.status, 400); assert.match(weak.j.error.message, /every human confirmation/); // AI output nobody refined cannot be approved
  await k.ok(k.admin.post(P + "/send-back"), 200); await k.ok(k.admin.put(P, { ...k.provenance, checklist: { ...CHECKLIST, license_present: false } }), 200); await k.ok(k.admin.post(P + "/review"), 200);
  assert.equal((await k.admin.post(P + "/approve")).status, 400);
  await k.ok(k.admin.post(P + "/send-back"), 200); await k.ok(k.admin.put(P, k.provenance), 200); await k.ok(k.admin.post(P + "/review"), 200); await k.ok(k.admin.post(P + "/approve"), 200);
  assert.equal((await k.admin.put(P, k.provenance)).status, 409); assert.equal((await k.admin.post(P + "/send-back")).status, 409); assert.equal((await k.admin.post(P + "/approve")).status, 409);
  assert.equal((await k.admin.post(P + "/amendments", { reason: "too short", changes: { a: 1 } })).status, 400); assert.equal((await k.admin.post(P + "/amendments", { reason: "Corrected the asset list", changes: {} })).status, 400);
  const am = await k.ok(k.admin.post(P + "/amendments", { reason: "Corrected the asset list after a license review", changes: { thirdPartyAssets: [] } }));
  const view = await k.ok(k.admin.get(P), 200); assert.equal(view.provenance.state, "approved"); assert.equal(view.amendments.length, 1); assert.equal(view.amendments[0].id, am.id);
  const logs = (await k.q("select action from admin_audit_logs where entity_id=$1 order by id", [view.provenance.id])).map((x) => x.action);
  for (const a of ["provenance.create", "provenance.update_draft", "provenance.reviewed", "provenance.send_back", "provenance.approved", "provenance.amend"]) assert.ok(logs.includes(a), a);
  const draftOnly = await k.addVersion(r.id, "1.1.0"); assert.equal((await k.admin.post(`${A}/versions/${draftOnly}/provenance/amendments`, { reason: "No record exists for this", changes: { a: 1 } })).status, 404);
});
test("slugs: renames redirect, every old slug stays reserved, archived slugs are never reused", async () => {
  const a = await k.publishNew({ title: "Slug Source" }), b = await k.publishNew({ title: "Slug Other" }); const c = t.client(); c.follow = false;
  await k.ok(k.admin.post(`${A}/resources/${a.id}/slug`, { slug: "slug-renamed" }), 200);
  const old = await c.get("/api/resources/slug-source"); assert.equal(old.status, 308); assert.equal(old.headers.get("location"), "/api/resources/slug-renamed"); assert.deepEqual(old.j, { redirect: { slug: "slug-renamed" } });
  assert.equal((await c.get("/api/resources/slug-renamed")).status, 200); assert.equal((await t.client().get("/api/resources/slug-source")).j.resource.slug, "slug-renamed"); // following the redirect works
  assert.equal((await k.admin.post(`${A}/resources/${b.id}/slug`, { slug: "slug-source" })).status, 409); // another resource cannot take an old slug
  assert.equal((await k.admin.post(`${A}/resources`, k.body({ title: "Taker", slug: "slug-source" }))).status, 409);
  assert.equal((await k.create({ title: "Slug Source" })).slug, "slug-source-2"); // auto-generated slugs skip reserved ones
  await k.ok(k.admin.post(`${A}/resources/${a.id}/slug`, { slug: "slug-source" }), 200); // going back to its own old slug is fine
  assert.equal((await c.get("/api/resources/slug-renamed")).status, 308);
  assert.equal((await k.admin.post(`${A}/resources/${a.id}/slug`, { slug: "x" })).status, 400);
  const hist = (await k.ok(k.admin.get(`${A}/resources/${a.id}`), 200)).resource.previousSlugs; assert.deepEqual(hist, ["slug-renamed"]);
  await k.ok(k.admin.post(`${A}/resources/${a.id}/archive`), 200);
  assert.equal((await c.get("/api/resources/slug-source")).status, 404); assert.equal((await c.get("/api/resources/slug-renamed")).status, 404); // archived: nothing public, no redirect
  assert.equal((await k.admin.post(`${A}/resources`, k.body({ title: "Reuse", slug: "slug-source" }))).status, 409); assert.equal((await k.admin.post(`${A}/resources/${a.id}/slug`, { slug: "again-new" })).status, 409); // frozen while archived
  assert.equal((await c.get("/api/resources/Slug-Source")).status, 404);
});
test("archive and restore: buyers keep access, the resource leaves the catalog, restoring needs the gate again", async () => {
  const p = await k.publishNew({ title: "Archive Me", accessType: "paid", priceMinor: 900, lemonProductId: "51", lemonVariantId: "52" }), buyer = await t.signup();
  const ent = await k.purchase(buyer.id, p.id); const entBefore = JSON.stringify(await k.q("select id, status, expires_at from entitlements where id=$1", [ent]));
  await k.ok(k.admin.post(`${A}/resources/${p.id}/archive`), 200); assert.equal((await k.admin.post(`${A}/resources/${p.id}/archive`)).status, 409);
  assert.equal(JSON.stringify(await k.q("select id, status, expires_at from entitlements where id=$1", [ent])), entBefore); // entitlements untouched
  assert.equal((await t.client().get(`/api/resources/${p.slug}`)).status, 404); assert.equal((await t.signup().then((u) => u.get(`/api/resources/${p.slug}`))).status, 404);
  const mine = await buyer.get(`/api/resources/${p.slug}`); assert.equal(mine.status, 200); assert.equal(mine.j.access.state, "purchased"); assert.equal(mine.j.resource.status, "archived");
  assert.equal((await t.client().get("/api/resources?q=Archive")).j.total, 0);
  const back = await k.ok(k.admin.post(`${A}/resources/${p.id}/restore`), 200); assert.equal(back.resource.status, "draft"); assert.equal((await k.admin.post(`${A}/resources/${p.id}/restore`)).status, 409);
  assert.equal((await t.client().get(`/api/resources/${p.slug}`)).status, 404); // a draft is not public
  await k.ok(k.admin.post(`${A}/resources/${p.id}/publish`, { versionId: p.versionId }), 200); // the already-published version re-publishes the resource through the gate
  assert.equal((await t.client().get(`/api/resources/${p.slug}`)).status, 200);
});
test("preview upload: size-limited, audited, blocked on archived resources", async () => {
  const r = await k.create({ title: "Preview Holder" });
  assert.equal((await k.admin.put(`${A}/resources/${r.id}/preview`, { html: "x".repeat(200_001) })).status, 400); assert.equal((await k.admin.put(`${A}/resources/${r.id}/preview`, { html: "" })).status, 400);
  await k.ok(k.admin.put(`${A}/resources/${r.id}/preview`, { html: "<h1>hello</h1>" }), 200); assert.equal((await k.ok(k.admin.get(`${A}/resources/${r.id}`), 200)).resource.hasPreview, true);
  assert.equal((await k.q("select count(*)::int n from admin_audit_logs where action='resource.set_preview' and entity_id=$1", [r.id]))[0].n, 1);
  await k.ok(k.admin.post(`${A}/resources/${r.id}/archive`), 200); assert.equal((await k.admin.put(`${A}/resources/${r.id}/preview`, { html: "<p>no</p>" })).status, 409);
});
test("taxonomy and licenses: unique slugs, immutable licenses, audited, no deletion", async () => {
  assert.equal((await k.admin.post(A + "/categories", { slug: "base-cat", name: "Dup" })).status, 409); assert.equal((await k.admin.post(A + "/tags", { slug: "base-tag", name: "Dup" })).status, 409);
  const c = await k.category("renamable", "Old name"); await k.ok(k.admin.patch(`${A}/categories/${c}`, { name: "New name" }), 200); assert.equal((await k.q("select slug, name from categories where id=$1", [c]))[0].name, "New name");
  assert.equal((await k.admin.post(A + "/licenses", { licenseType: "commercial", version: "base", title: "Dup license", bodyMarkdown: "x".repeat(40) })).status, 409);
  assert.equal((await k.admin.patch(`${A}/licenses/${k.lic}`, { title: "Changed" })).status, 404); // there is no way to edit a license over the API
  assert.equal((await k.admin.post(A + "/licenses", { licenseType: "commercial", version: "short", title: "T", bodyMarkdown: "too short" })).status, 400);
  const logs = (await k.ok(k.admin.get(A + "/audit-logs?limit=200"), 200)).items.map((x: any) => x.action); for (const a of ["category.create", "tag.create", "license.create", "category.update"]) assert.ok(logs.includes(a), a);
});
