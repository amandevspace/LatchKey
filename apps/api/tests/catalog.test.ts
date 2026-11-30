import test from "node:test";
import assert from "node:assert/strict";
import { startTestApp } from "./helpers.js";
import { kit } from "./kit.js";

let t: Awaited<ReturnType<typeof startTestApp>>, k: Awaited<ReturnType<typeof kit>>;
const R: Record<string, { id: string; slug: string; versionId: string }> = {}; let lic2 = "";
test.before(async () => {
  t = await startTestApp(); k = await kit(t);
  const [auth, marketing, effects] = [await k.category("auth", "Authentication"), await k.category("marketing", "Marketing"), await k.category("effects", "Effects")];
  const [login, glass, pricing, cursor] = [await k.tag("login", "Login"), await k.tag("glass", "Glass"), await k.tag("pricing", "Pricing"), await k.tag("cursor", "Cursor")];
  R.login = await k.publishNew({ title: "Glass Login", categoryId: auth, tagIds: [login, glass], framework: "nextjs", featured: true, codePreview: "export const secretCode = 1;", shortDescription: "A frosted glass sign-in form for apps." });
  R.pricing = await k.publishNew({ title: "Pricing Section", resourceType: "section", accessType: "paid", priceMinor: 900, lemonProductId: "61", lemonVariantId: "62", categoryId: marketing, tagIds: [pricing], framework: "react", codePreview: "paid code" });
  R.cursor = await k.publishNew({ title: "Cursor Glow", resourceType: "effect", accessType: "premium", categoryId: effects, tagIds: [cursor, glass], framework: "vanilla", codePreview: "premium code" });
  R.aurora = await k.publishNew({ title: "Aurora Background", resourceType: "effect", accessType: "premium", priceMinor: 1900, lemonProductId: "71", lemonVariantId: "72", categoryId: effects, tagIds: [glass], framework: "vanilla" });
  await k.create({ title: "Hidden Draft" });
  const arch = await k.publishNew({ title: "Old Archived Thing", categoryId: auth }); await k.ok(k.admin.post(`/api/admin/resources/${arch.id}/archive`), 200); R.archived = arch;
});
test.after(async () => { await t.close(); });
const list = async (qs = "") => (await t.client().get("/api/resources" + qs)).j;
const titles = (d: any) => d.items.map((x: any) => x.title);

test("catalog lists only published resources and exposes only public, light fields", async () => {
  const d = await list(); assert.equal(d.total, 4); assert.ok(!titles(d).includes("Hidden Draft") && !titles(d).includes("Old Archived Thing"));
  assert.deepEqual(Object.keys(d.items[0]).sort(), ["accessType", "category", "currency", "featured", "framework", "id", "language", "latestVersion", "priceMinor", "publishedAt", "resourceType", "shortDescription", "slug", "styling", "tags", "thumbnailUrl", "title"].sort());
  assert.ok(!JSON.stringify(d).match(/secretCode|paid code|premium code|storage|checksum|lemon|resources\/|html|<script/i));
  assert.equal(d.items[0].title, "Glass Login"); // featured first
  const card = d.items.find((x: any) => x.title === "Pricing Section"); assert.deepEqual(card.category, { slug: "marketing", name: "Marketing" }); assert.equal(card.latestVersion, "1.0.0"); assert.deepEqual(card.tags, [{ slug: "pricing", name: "Pricing" }]);
});
test("pagination and sorting", async () => {
  const p1 = await list("?limit=2&page=1"), p2 = await list("?limit=2&page=2"), p3 = await list("?limit=2&page=3");
  assert.equal(p1.items.length, 2); assert.equal(p1.hasNext, true); assert.equal(p2.items.length, 2); assert.equal(p2.hasNext, false); assert.equal(p3.items.length, 0); assert.equal(p1.total, 4);
  assert.equal(new Set([...titles(p1), ...titles(p2)]).size, 4); // no overlap between pages
  assert.deepEqual(titles(await list("?sort=title")), ["Aurora Background", "Cursor Glow", "Glass Login", "Pricing Section"]);
  for (const bad of ["?limit=100", "?limit=0", "?page=0", "?type=plugin", "?access=gold", "?sort=random", "?category=Not%20A%20Slug", "?featured=false"]) assert.equal((await t.client().get("/api/resources" + bad)).status, 400, bad);
});
test("filters: category, tag, type, access, framework, featured and search combine", async () => {
  assert.deepEqual(titles(await list("?category=auth")), ["Glass Login"]); assert.deepEqual(titles(await list("?tag=pricing")), ["Pricing Section"]);
  assert.deepEqual(titles(await list("?type=effect&sort=title")), ["Aurora Background", "Cursor Glow"]); assert.deepEqual(titles(await list("?access=paid")), ["Pricing Section"]);
  assert.deepEqual(titles(await list("?framework=vanilla&access=premium&sort=title")), ["Aurora Background", "Cursor Glow"]); assert.deepEqual(titles(await list("?featured=true")), ["Glass Login"]);
  assert.equal((await list("?tag=glass")).total, 3); assert.deepEqual(titles(await list("?tag=glass&type=effect&category=effects&sort=title")), ["Aurora Background", "Cursor Glow"]);
  assert.deepEqual(titles(await list("?q=glow")), ["Cursor Glow"]); assert.deepEqual(titles(await list("?q=frosted")), ["Glass Login"]); assert.ok(titles(await list("?q=cursor")).includes("Cursor Glow")); // description and tag-name matches
  assert.deepEqual(titles(await list("?q=pric")), ["Pricing Section"]); // prefix of a title
  assert.equal((await list("?q=archived")).total, 0); assert.equal((await list("?q=hidden")).total, 0);
});
test("search treats user input literally: wildcards and SQL do nothing special", async () => {
  for (const q of ["%", "_", "\\", "'; drop table resources; --", "a%b", "\" OR 1=1"]) { const r = await t.client().get("/api/resources?q=" + encodeURIComponent(q)); assert.equal(r.status, 200, q); assert.equal(r.j.total, 0, q); }
  assert.equal((await t.client().get("/api/resources?q=" + "x".repeat(81))).status, 400); assert.equal((await list()).total, 4);
});
test("categories and tags report counts of published resources only", async () => {
  const cats = (await t.client().get("/api/categories")).j.items, tags = (await t.client().get("/api/tags")).j.items;
  assert.equal(cats.find((c: any) => c.slug === "auth").count, 1); // the archived resource is not counted
  assert.equal(cats.find((c: any) => c.slug === "effects").count, 2); assert.equal(tags.find((x: any) => x.slug === "glass").count, 3); assert.ok(!tags.find((x: any) => x.slug === "base-tag"));
});
test("access state is computed by the server for every kind of viewer", async () => {
  const d = async (c: { get: (p: string) => Promise<any> }, slug: string) => (await c.get("/api/resources/" + slug)).j;
  const guest = t.client(), u = await t.signup();
  for (const r of [R.login, R.pricing, R.cursor]) assert.deepEqual((await d(guest, r.slug)).access, { state: "login_required" });
  assert.deepEqual((await d(u, R.login.slug)).access, { state: "free" });
  assert.deepEqual((await d(u, R.pricing.slug)).access, { state: "purchase_required", priceMinor: 900, currency: "USD" });
  assert.deepEqual((await d(u, R.cursor.slug)).access, { state: "premium_locked", priceMinor: null, currency: "USD" }); assert.equal((await d(u, R.aurora.slug)).access.priceMinor, 1900);
  assert.equal((await d(k.admin, R.pricing.slug)).access.state, "admin");
  const e = await k.unlock(u.id, { credits: 3 }); let s = (await d(u, R.cursor.slug)).access; assert.equal(s.state, "premium_unlocked"); assert.equal(s.creditsLeft, 3);
  assert.equal((await d(u, R.pricing.slug)).access.state, "purchase_required"); // an ad unlock never opens paid resources
  await t.pool.query("update entitlements set download_credits=0 where id=$1", [e]); assert.equal((await d(u, R.cursor.slug)).access.state, "premium_out_of_credits");
  await t.pool.query("update entitlements set download_credits=2, expires_at = now() - interval '1 minute' where id=$1", [e]); assert.equal((await d(u, R.cursor.slug)).access.state, "premium_expired");
  await t.pool.query("update entitlements set status='revoked', revoked_at=now() where id=$1", [e]); assert.equal((await d(u, R.cursor.slug)).access.state, "premium_locked");
  const e2 = await k.unlock(u.id, { credits: 1 }); assert.equal((await d(u, R.cursor.slug)).access.state, "premium_unlocked"); assert.equal((await d(u, R.aurora.slug)).access.state, "premium_unlocked"); // unlock covers all premium resources
  await t.pool.query("update entitlements set status='revoked', revoked_at=now() where id=$1", [e2]);
  await k.purchase(u.id, R.pricing.id); const own = await d(u, R.pricing.slug); assert.equal(own.access.state, "purchased"); assert.equal((await d(u, R.login.slug)).access.state, "free");
  const other = await t.signup(); assert.equal((await d(other, R.pricing.slug)).access.state, "purchase_required"); // someone else's purchase grants nothing
});
test("code is shown only to those who may have it (premium code waits for download)", async () => {
  const code = async (c: any, slug: string) => (await c.get("/api/resources/" + slug)).j.resource.codePreview;
  const guest = t.client(), u = await t.signup(), buyer = await t.signup(), vip = await t.signup();
  assert.equal(await code(guest, R.login.slug), null); assert.equal(await code(u, R.login.slug), "export const secretCode = 1;");
  assert.equal(await code(u, R.pricing.slug), null); await k.purchase(buyer.id, R.pricing.id); assert.equal(await code(buyer, R.pricing.slug), "paid code");
  await k.unlock(vip.id); assert.equal(await code(vip, R.cursor.slug), null); assert.equal(await code(u, R.cursor.slug), null); assert.equal(await code(k.admin, R.cursor.slug), "premium code");
});
test("detail: license terms, published versions only, and unavailable resources are invisible", async () => {
  const guest = t.client(), d = (await guest.get("/api/resources/" + R.login.slug)).j.resource;
  assert.equal(d.license.type, "commercial"); assert.equal(d.license.terms.resale, false); assert.equal(d.previewUrl, null); assert.equal(d.versions.length, 1); assert.equal(d.versions[0].version, "1.0.0");
  const draftV = await k.addVersion(R.login.id, "1.1.0"); // uploaded but not published
  assert.deepEqual((await guest.get("/api/resources/" + R.login.slug)).j.resource.versions.map((v: any) => v.version), ["1.0.0"]); void draftV;
  for (const s of [R.archived.slug, "hidden-draft", "does-not-exist"]) assert.equal((await guest.get("/api/resources/" + s)).status, 404, s);
  assert.equal((await k.admin.get("/api/resources/hidden-draft")).status, 200); // admins can preview drafts
  assert.equal((await guest.get("/api/resources/hidden-draft")).j.error.code, "RESOURCE_NOT_FOUND");
});
test("a buyer keeps the license terms they bought even after the license changes", async () => {
  const buyer = await t.signup(); await k.purchase(buyer.id, R.pricing.id);
  lic2 = await k.license("2.0", { allowsResale: true, bodyMarkdown: "Version two of the license. Resale of the files is now permitted by this license." });
  const v2 = await k.addVersion(R.pricing.id, "2.0.0", "section", lic2); await k.approve(v2); assert.equal((await k.publish(R.pricing.id, v2)).status, 422); // a different license needs explicit confirmation
  await k.ok(k.admin.post(`/api/admin/resources/${R.pricing.id}/publish`, { versionId: v2, acceptLicenseChange: true }), 200);
  const pub = (await t.client().get("/api/resources/" + R.pricing.slug)).j.resource; assert.equal(pub.license.version, "2.0"); assert.equal(pub.license.terms.resale, true); assert.equal(pub.latestVersion, "2.0.0"); // new buyers see the new terms
  const mine = (await buyer.get("/api/resources/" + R.pricing.slug)).j; assert.equal(mine.resource.purchasedLicense.version, "base"); assert.equal(mine.resource.purchasedLicense.terms.resale, false); // the buyer holds the old snapshot
  assert.equal(mine.access.state, "purchased"); assert.equal(mine.resource.versions.length, 2); assert.equal(mine.resource.versions[0].version, "2.0.0"); // and can see every published version
});
