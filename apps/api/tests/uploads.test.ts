import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { UPLOAD_DIR } from "../src/routes/admin.js";
import { R2Storage } from "../src/storage/r2.js";
import { startFakeS3 } from "./fake-s3.js";
import { startTestApp } from "./helpers.js";
import { kit } from "./kit.js";
import { buildZip, goodPackage } from "./zip.js";

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0xd0, 0, 0, 0]), Buffer.from("WEBP"), Buffer.alloc(200, 2)]);
let t: Awaited<ReturnType<typeof startTestApp>>, k: Awaited<ReturnType<typeof kit>>; const A = "/api/admin";
test.before(async () => { t = await startTestApp(); k = await kit(t); });
test.after(async () => { await t.close(); });
const q = (sql: string, p: unknown[] = []) => t.pool.query(sql, p).then((r) => r.rows);
const files = (dir: string): string[] => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]) : [];
const state = () => ({ tmp: fs.readdirSync(UPLOAD_DIR).length, objects: files(t.storageDir).length });
const follow = async (c: any, url: string) => { const r = await c.req("GET", url); assert.equal(r.status, 302, url); return fetch(t.base + r.headers.get("location")); };

test("every admin mutation is closed to guests and ordinary users, including with client-supplied admin claims", async () => {
  const user = await t.signup(), id = "00000000-0000-4000-8000-000000000000", before = state(), zipBytes = goodPackage();
  const calls: [string, string, (c: any, extra?: Record<string, string>) => Promise<any>][] = [
    ["POST", `/resources/${id}/versions`, (c, x = {}) => c.send("POST", `${A}/resources/${id}/versions?isAdmin=true`, { version: "1.0.0", licenseId: k.lic, ...x }, zipBytes, "p.zip")],
    ["PUT", `/resources/${id}/images/thumbnail`, (c, x = {}) => c.send("PUT", `${A}/resources/${id}/images/thumbnail`, x, png, "t.png")],
    ["POST", `/resources/${id}/images`, (c, x = {}) => c.send("POST", `${A}/resources/${id}/images`, x, png, "g.png")],
    ["DELETE", `/resources/${id}/images/${id}`, (c) => c.req("DELETE", `${A}/resources/${id}/images/${id}`)],
    ["POST", "/resources", (c, x = {}) => c.post(`${A}/resources`, { title: "Nope", resourceType: "component", accessType: "free", ...x })],
    ["PATCH", `/resources/${id}`, (c, x = {}) => c.patch(`${A}/resources/${id}`, { title: "Nope", ...x })],
    ["POST", `/resources/${id}/publish`, (c, x = {}) => c.post(`${A}/resources/${id}/publish`, { versionId: id, ...x })],
    ["POST", `/resources/${id}/archive`, (c) => c.post(`${A}/resources/${id}/archive`)], ["POST", `/resources/${id}/restore`, (c) => c.post(`${A}/resources/${id}/restore`)],
    ["PUT", `/resources/${id}/preview`, (c) => c.put(`${A}/resources/${id}/preview`, { html: "<p>x</p>" })], ["PUT", `/versions/${id}/provenance`, (c) => c.put(`${A}/versions/${id}/provenance`, k.provenance)],
    ["POST", `/versions/${id}/provenance/approve`, (c) => c.post(`${A}/versions/${id}/provenance/approve`)], ["GET", "/dashboard", (c) => c.get(`${A}/dashboard`)],
    ["GET", "/upload-attempts", (c) => c.get(`${A}/upload-attempts`)], ["GET", `/resources/${id}/publish-check?versionId=${id}`, (c) => c.get(`${A}/resources/${id}/publish-check?versionId=${id}`)],
  ];
  for (const [m, p, call] of calls) {
    assert.equal((await call(t.client())).status, 401, `${m} ${p} (guest)`);
    for (const claims of [{}, { isAdmin: "true", role: "admin", admin: "1" }] as Record<string, string>[]) assert.equal((await call(user, claims)).status, 403, `${m} ${p} (user ${JSON.stringify(claims)})`);
  }
  for (const h of [{ "X-Admin": "1", "X-Role": "admin", "X-User-Role": "admin" }]) assert.equal((await user.req("GET", `${A}/dashboard?isAdmin=true&role=admin`, undefined, h)).status, 403);
  const forged = await fetch(t.base + `${A}/dashboard`, { headers: { cookie: `${user.sid}; role=admin; isAdmin=true; admin=1` } }); assert.equal(forged.status, 403);
  assert.deepEqual(state(), before); // no file reached disk or storage
});
test("admin role is read from the database on every request: demotion takes effect immediately", async () => {
  const a = await t.signup(); await t.pool.query("update users set role='admin' where id=$1", [a.id]); assert.equal((await a.get(`${A}/dashboard`)).status, 200);
  await t.pool.query("update users set role='user' where id=$1", [a.id]); assert.equal((await a.get(`${A}/dashboard`)).status, 403);
});
test("an administrator can upload; every attempt is recorded; rejected ones carry their reasons", async () => {
  const r = await k.create({ title: "Upload Subject" }), up = (f: Record<string, string>, file?: Buffer, name = "package.zip") => k.admin.send("POST", `${A}/resources/${r.id}/versions`, { licenseId: k.lic, ...f }, file, name);
  const before = state(), good = await up({ version: "1.0.0" }, goodPackage()); assert.equal(good.status, 201);
  const rejected = [await up({ version: "1.1.0" }, buildZip([{ name: "x.txt", data: "no manifest" }])), await up({ version: "1.1.0" }, Buffer.from("plain text")), await up({ version: "1.1.0" }, goodPackage({ version: "9.9.9" })), await up({ version: "1.1.0" }, undefined)];
  assert.ok(rejected.every((x) => x.status === 422)); const big = await up({ version: "1.2.0" }, Buffer.alloc(51 * 1024 * 1024, 1)); assert.equal(big.status, 413);
  const rows = await q("select * from upload_attempts where resource_id=$1 order by created_at", [r.id]); assert.equal(rows.length, 6);
  assert.equal(rows[0].outcome, "accepted"); assert.equal(rows[0].filename, "package.zip"); assert.ok(rows[0].version_id); assert.equal(rows[0].admin_id, k.admin.id); assert.ok(Number(rows[0].byte_size) > 100);
  const rej = rows.slice(1); assert.ok(rej.every((x) => x.outcome === "rejected" && !x.version_id)); assert.equal(rej.filter((x) => x.error_code === "INVALID_PACKAGE").length, 4); assert.equal(rej[4].error_code, "LIMIT_FILE_SIZE");
  assert.ok(rej[0].problems.some((p: string) => /required/.test(p))); assert.ok(rej[2].problems.some((p: string) => /does not match/.test(p)));
  assert.equal((await k.admin.get(`${A}/upload-attempts?outcome=rejected`)).j.items.filter((x: any) => x.resource_id === r.id).length, 5);
  assert.deepEqual({ ...state(), objects: state().objects - before.objects }, { tmp: before.tmp, objects: 1 }); // only the accepted package was stored; no temp files remain
  assert.equal((await q("select count(*)::int n from resource_versions where resource_id=$1", [r.id]))[0].n, 1);
  await assert.rejects(t.pool.query("update upload_attempts set outcome='accepted' where resource_id=$1", [r.id]), /immutable/);
});
test("failed uploads leave no orphaned objects, versions or temp files", async () => {
  const r = await k.create({ title: "Failure Cleanup" }), pkg = goodPackage({ version: "1.0.0" }), sha = crypto.createHash("sha256").update(pkg).digest("hex"), key = `resources/${r.id}/1.0.0/${sha}.zip`;
  const up = () => k.admin.send("POST", `${A}/resources/${r.id}/versions`, { licenseId: k.lic, version: "1.0.0" }, pkg, "p.zip"), before = state();
  const put = t.storage.put.bind(t.storage); (t.storage as any).put = async () => { throw new Error("storage write failed"); };
  const a = await up(); (t.storage as any).put = put; assert.equal(a.status, 500); assert.deepEqual(state(), before); assert.equal((await q("select count(*)::int n from resource_versions where resource_id=$1", [r.id]))[0].n, 0);
  assert.equal((await q("select outcome from upload_attempts where resource_id=$1 order by created_at desc limit 1", [r.id]))[0].outcome, "rejected");
  // the object is written, then the database refuses the version (a conflicting version appears in between): the object must be removed
  (t.storage as any).put = async (...args: any[]) => { await (put as any)(...args); await t.pool.query("insert into resource_versions(resource_id,version,package_storage_key,file_size,checksum_sha256,created_by,license_id) values($1,'1.0.0','other-key',1,'c',$2,$3)", [r.id, k.admin.id, k.lic]); await t.pool.query("insert into version_states(version_id) select id from resource_versions where package_storage_key='other-key'"); };
  const b = await up(); (t.storage as any).put = put; assert.equal(b.status, 409); assert.equal(await t.storage.exists(key), false); assert.equal(fs.readdirSync(UPLOAD_DIR).length, before.tmp);
});
test("images: validated by content, stored privately, served through signed redirects, replaceable and removable", async () => {
  const r = await k.create({ title: "Image Subject" }), put = (name: string, file?: Buffer, fields: Record<string, string> = {}) => k.admin.send("PUT", `${A}/resources/${r.id}/images/thumbnail`, fields, file, name), post = (name: string, file?: Buffer, fields: Record<string, string> = {}) => k.admin.send("POST", `${A}/resources/${r.id}/images`, fields, file, name);
  const tmp = fs.readdirSync(UPLOAD_DIR).length, objs = state().objects;
  for (const [name, file] of [["a.png", Buffer.from("GIF89a-not-allowed")], ["a.png", Buffer.from("<svg onload=alert(1)></svg>")], ["a.png", Buffer.from("MZ\x90\x00 exe pretending")], ["a.png", Buffer.alloc(0)], ["a.png", Buffer.from("just text")]] as const) { const x = await put(name, file); assert.equal(x.status, 400, name); }
  assert.equal((await put("big.png", Buffer.concat([png, Buffer.alloc(2 * 1024 * 1024)]))).status, 413); assert.equal((await put("a.png", png, { alt: "x".repeat(201) })).status, 400); assert.equal((await put("a.png")).status, 400);
  assert.deepEqual({ tmp: fs.readdirSync(UPLOAD_DIR).length, objects: state().objects }, { tmp, objects: objs }); // rejected images stored nothing
  const t1 = await put("whatever.bin", png, { alt: "First" }); assert.equal(t1.status, 200); // the name does not matter; the bytes do
  const stored = (await q("select * from resource_images where resource_id=$1", [r.id]))[0]; assert.equal(stored.content_type, "image/png"); assert.match(stored.storage_key, /^images\/.+\.png$/); assert.ok(await t.storage.exists(stored.storage_key));
  assert.equal((await put("b.jpg", jpg)).status, 200); const rows = await q("select * from resource_images where resource_id=$1 and kind='thumbnail'", [r.id]); assert.equal(rows.length, 1); assert.equal(rows[0].content_type, "image/jpeg");
  assert.equal(await t.storage.exists(stored.storage_key), false); // the replaced thumbnail's object was removed
  for (const f of [png, webp, jpg]) assert.equal((await post("g", f)).status, 201); for (let i = 0; i < 5; i++) assert.equal((await post("g", Buffer.concat([png, Buffer.from([i, i, i])]))).status, 201);
  assert.equal((await post("g", Buffer.concat([png, Buffer.from([9, 9, 9])]))).status, 409); assert.equal((await post("g", png)).status, 409);
  const guest = t.client(); guest.follow = false; assert.equal((await guest.get(`/api/resources/${r.slug}/images/${rows[0].id}`)).status, 404); // a draft's images are not public
  k.admin.follow = false; const adminView = await follow(k.admin, `/api/resources/${r.slug}/images/${rows[0].id}`); k.admin.follow = true; assert.equal(adminView.status, 200); assert.equal(adminView.headers.get("content-type"), "image/jpeg");
  const v = await k.addVersion(r.id); await k.approve(v); await k.ok(k.publish(r.id, v), 200);
  guest.follow = false; const resp = await guest.get(`/api/resources/${r.slug}/images/${rows[0].id}`); assert.equal(resp.status, 302); assert.match(resp.headers.get("cache-control")!, /private/); assert.equal(resp.headers.get("x-content-type-options"), "nosniff");
  const img = await fetch(t.base + resp.headers.get("location")!); assert.equal(img.status, 200); assert.deepEqual(Buffer.from(await img.arrayBuffer()), jpg);
  const card = (await t.client().get("/api/resources?q=Image%20Subject")).j.items[0]; assert.equal(card.thumbnailUrl, `/api/resources/${r.slug}/images/${rows[0].id}`);
  const detail = (await t.client().get(`/api/resources/${r.slug}`)).j.resource; assert.equal(detail.images.filter((i: any) => i.kind === "gallery").length, 8); assert.equal(detail.images[0].kind, "thumbnail");
  const gal = (await q("select id, storage_key from resource_images where resource_id=$1 and kind='gallery' limit 1", [r.id]))[0]; await k.ok(k.admin.req("DELETE", `${A}/resources/${r.id}/images/${gal.id}`), 200); assert.equal(await t.storage.exists(gal.storage_key), false);
  assert.equal((await k.admin.req("DELETE", `${A}/resources/${r.id}/images/${gal.id}`)).status, 404);
  await k.ok(k.admin.post(`${A}/resources/${r.id}/archive`), 200); assert.equal((await put("c.png", png)).status, 409); assert.equal((await post("c.png", png)).status, 409); assert.equal(fs.readdirSync(UPLOAD_DIR).length, tmp);
});
test("the dashboard reports only real data (and nothing when there is none)", async () => {
  const fresh = await startTestApp(); try {
    const kk = await kit(fresh), d = (await kk.admin.get(`${A}/dashboard`)).j;
    assert.deepEqual(d.resources, { draft: 0, published: 0, archived: 0 }); assert.deepEqual(d.versions, { validatedDraft: 0, published: 0 }); assert.equal(d.failedValidationLast7Days, 0); assert.equal(d.downloadsLast7Days, 0); assert.deepEqual(d.drafts, []); assert.deepEqual(d.recentUploads, []);
    assert.equal((await fresh.client().get("/api/resources")).j.total, 0); // no placeholder products in the database
    const a = await kk.create({ title: "Dash A" }), b = await kk.create({ title: "Dash B" }); await kk.addVersion(a.id); await kk.addVersion(b.id); const p = await kk.publishNew({ title: "Dash C" }); await kk.ok(kk.admin.post(`${A}/resources/${a.id}/archive`), 200);
    await kk.admin.send("POST", `${A}/resources/${b.id}/versions`, { licenseId: kk.lic, version: "2.0.0" }, Buffer.from("bad"), "bad.zip");
    const u = await fresh.signup(); await u.post(`/api/resources/${p.slug}/download`, {});
    const e = (await kk.admin.get(`${A}/dashboard`)).j; assert.deepEqual(e.resources, { draft: 1, published: 1, archived: 1 }); assert.deepEqual(e.versions, { validatedDraft: 2, published: 1 }); assert.equal(e.failedValidationLast7Days, 1); assert.equal(e.downloadsLast7Days, 1);
    assert.deepEqual(e.drafts.map((x: any) => [x.title, x.versions]), [["Dash B", 1]]); assert.equal(e.recentUploads.length, 4); assert.equal(e.recentUploads[0].outcome, "rejected");
    const detail = (await kk.admin.get(`${A}/resources/${p.id}`)).j.resource; assert.equal(detail.versions[0].lifecycle, "published"); assert.equal(detail.versions[0].createdBy, "User"); assert.ok(detail.versions[0].publishedBy);
    const bd = (await kk.admin.get(`${A}/resources/${b.id}`)).j.resource; assert.equal(bd.versions[0].lifecycle, "validated"); assert.equal((await kk.admin.get(`${A}/resources/${a.id}`)).j.resource.archivedBy.name, "User");
  } finally { await fresh.close(); }
});
test("account endpoints and integration status describe the real state of the system", async () => {
  assert.equal((await t.client().get("/api/account/library")).status, 401); assert.equal((await t.client().get("/api/account/downloads")).status, 401);
  const s = (await t.client().get("/api/integrations/status")).j; assert.deepEqual(s, { downloads: "ready", storage: "local_development_only", payments: "not_ready", rewardedAds: "not_ready", email: "development_only" });
  const p = await k.publishNew({ title: "Acct Paid", accessType: "paid", priceMinor: 900, lemonProductId: "901", lemonVariantId: "902" }), pr = await k.publishNew({ title: "Acct Prem", resourceType: "effect", accessType: "premium" }), u = await t.signup();
  assert.deepEqual((await u.get("/api/account/library")).j, { purchases: [], premium: null, recentDownloads: [] });
  await k.purchase(u.id, p.id); await k.unlock(u.id, { credits: 2 }); await u.post(`/api/resources/${p.slug}/download`, {}); await u.post(`/api/resources/${pr.slug}/download`, {});
  const lib = (await u.get("/api/account/library")).j; assert.equal(lib.purchases.length, 1); assert.equal(lib.purchases[0].slug, p.slug); assert.equal(lib.purchases[0].license.version, "base"); assert.equal(lib.premium.creditsLeft, 1); assert.equal(lib.recentDownloads.length, 2);
  assert.deepEqual(lib.recentDownloads.map((d: any) => d.reason).sort(), ["ad_unlock", "purchase"]); const pg = (await u.get("/api/account/downloads?limit=1&page=2")).j; assert.equal(pg.total, 2); assert.equal(pg.items.length, 1); assert.equal(pg.hasNext, false);
  assert.equal((await (await t.signup()).get("/api/account/library")).j.purchases.length, 0); // someone else's library is empty
});
test("end to end with R2-style private storage: objects live in the bucket, downloads use signed bucket URLs, outages are reported", async () => {
  const creds = { bucket: "latchkey-private", accessKeyId: "AKIAE2E", secretAccessKey: "e2e-secret-value-1234567890" }, s3 = await startFakeS3(creds);
  const e2e = await startTestApp({}, { storage: new R2Storage({ endpoint: s3.endpoint, ...creds }) });
  try {
    const kk = await kit(e2e), r = await kk.publishNew({ title: "R2 Subject" }); await kk.admin.send("PUT", `${A}/resources/${r.id}/images/thumbnail`, {}, png, "t.png");
    assert.equal(files(e2e.storageDir).length, 0); assert.ok([...s3.objects.keys()].some((x) => x.startsWith("resources/")) && [...s3.objects.keys()].some((x) => x.startsWith("images/"))); // nothing on local disk
    const u = await e2e.signup(), d = (await u.post(`/api/resources/${r.slug}/download`, {})).j.download; const link = new URL(d.url);
    assert.equal(link.origin, s3.endpoint); assert.equal(link.searchParams.get("X-Amz-Expires"), "60"); assert.ok(link.searchParams.get("X-Amz-Signature"));
    const body = Buffer.from(await (await fetch(d.url)).arrayBuffer()); assert.equal(crypto.createHash("sha256").update(body).digest("hex"), (await e2e.pool.query("select checksum_sha256 from resource_versions where id=$1", [r.versionId])).rows[0].checksum_sha256);
    assert.equal((await fetch(`${s3.endpoint}/${creds.bucket}/${[...s3.objects.keys()].find((x) => x.startsWith("resources/"))}`)).status, 403); // the object has no public URL
    assert.equal((await fetch(e2e.base + "/ready")).status, 200); assert.equal((await e2e.client().get("/api/integrations/status")).j.storage, "r2");
    s3.setDown(true); assert.equal((await fetch(e2e.base + "/ready")).status, 503); const out = await u.post(`/api/resources/${r.slug}/download`, {}); assert.equal(out.status, 503); assert.equal(out.j.error.code, "STORAGE_UNAVAILABLE");
    s3.setDown(false); assert.equal((await fetch(e2e.base + "/ready")).status, 200); assert.equal((await u.post(`/api/resources/${r.slug}/download`, {})).status, 200);
  } finally { await e2e.close(); await s3.close(); }
});
