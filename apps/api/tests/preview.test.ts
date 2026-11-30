import test from "node:test";
import assert from "node:assert/strict";
import { ConfigError, loadConfig } from "../src/config.js";
import { startTestApp } from "./helpers.js";
import { kit } from "./kit.js";

let t: Awaited<ReturnType<typeof startTestApp>>, k: Awaited<ReturnType<typeof kit>>;
test.before(async () => { t = await startTestApp(); k = await kit(t); });
test.after(async () => { await t.close(); });
const HTML = `<!doctype html><button id="b">Hi</button><script>document.getElementById('b').onclick=()=>fetch('/api/auth/me',{credentials:'include'})</script>`;
const get = (p: string, headers: Record<string, string> = {}) => fetch(t.previewBase + p, { headers });

test("a published preview is served verbatim with a strict sandbox policy, and never sets cookies", async () => {
  const p = await k.publishNew({ title: "Preview Subject" }); await k.ok(k.admin.put(`/api/admin/resources/${p.id}/preview`, { html: HTML }), 200);
  const r = await get(`/preview/${p.slug}`); assert.equal(r.status, 200); assert.equal(await r.text(), HTML); assert.match(r.headers.get("content-type")!, /^text\/html/);
  const csp = r.headers.get("content-security-policy")!;
  for (const d of ["sandbox allow-scripts", "default-src 'none'", "connect-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors http://localhost:3000"]) assert.ok(csp.includes(d), d);
  assert.ok(!csp.includes("allow-same-origin") && !csp.includes("allow-top-navigation") && !csp.includes("allow-forms") && !csp.includes("allow-popups")); // the sandbox cannot be escaped by the document
  assert.equal(r.headers.get("x-content-type-options"), "nosniff"); assert.equal(r.headers.get("referrer-policy"), "no-referrer"); assert.equal(r.headers.get("set-cookie"), null);
  assert.match(r.headers.get("permissions-policy")!, /camera=\(\)/);
  const withCookie = await get(`/preview/${p.slug}`, { cookie: "sid=anything-the-browser-might-send" }); assert.equal(withCookie.headers.get("set-cookie"), null); assert.equal(await withCookie.text(), HTML); // cookies are ignored entirely
});
test("only published resources have a public preview; everything else is 404", async () => {
  const draft = await k.create({ title: "Draft Preview" }); await k.ok(k.admin.put(`/api/admin/resources/${draft.id}/preview`, { html: "<p>draft</p>" }), 200);
  const arch = await k.publishNew({ title: "Archived Preview" }); await k.ok(k.admin.put(`/api/admin/resources/${arch.id}/preview`, { html: "<p>arch</p>" }), 200); await k.ok(k.admin.post(`/api/admin/resources/${arch.id}/archive`), 200);
  const none = await k.publishNew({ title: "No Preview Doc" });
  for (const p of [`/preview/${draft.slug}`, `/preview/${arch.slug}`, `/preview/${none.slug}`, "/preview/does-not-exist", "/preview/Bad%20Slug", "/preview/", "/", "/api/resources", "/api/auth/me", "/admin"]) assert.equal((await get(p)).status, 404, p);
  assert.equal((await fetch(t.previewBase + `/preview/${none.slug}`, { method: "POST", body: "x" })).status, 404);
  assert.equal((await get("/health")).status, 200);
});
test("the API never inlines preview code and points to a different origin", async () => {
  const p = await k.publishNew({ title: "Linked Preview" }); await k.ok(k.admin.put(`/api/admin/resources/${p.id}/preview`, { html: HTML }), 200);
  const body = await t.client().get(`/api/resources/${p.slug}`), json = JSON.stringify(body.j);
  assert.ok(!json.includes("<script") && !json.includes("getElementById")); const url = new URL(body.j.resource.previewUrl); assert.equal(url.pathname, `/preview/${p.slug}`);
  assert.equal(url.origin, t.config.previewOrigin); assert.ok(!t.config.allowedOrigins.includes(url.origin)); // never an origin that holds cookies or may call the API
  assert.ok(!JSON.stringify((await t.client().get("/api/resources")).j).includes("<script")); // listings carry no preview markup either
  assert.equal((await t.client().get("/api/resources/" + p.slug + "/preview")).status, 404); // there is no preview route on the API origin
});
test("session cookies are host-only, so a sibling preview host never receives them", async () => {
  const c = t.client(); const r = await fetch(t.base + "/api/auth/signup", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" }, body: JSON.stringify({ name: "C", email: "cookie@x.com", password: "password123" }) });
  const sc = r.headers.get("set-cookie")!; assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Lax/); assert.ok(!/Domain=/i.test(sc)); void c;
});
test("configuration refuses a preview origin that could share cookies or APIs with the app", () => {
  const base = { DATABASE_URL: "postgres://x/y", NODE_ENV: "test", APP_URL: "http://localhost:3000" };
  assert.throws(() => loadConfig({ ...base, PREVIEW_ORIGIN: "http://localhost:3000" }), /different origin/); assert.throws(() => loadConfig({ ...base, ALLOWED_ORIGINS: "http://localhost:4001" }), /different origin/);
  assert.equal(loadConfig({ ...base, PREVIEW_ORIGIN: "http://localhost:4001" }).previewOrigin, "http://localhost:4001");
  const prod = { ...base, NODE_ENV: "production", SESSION_SECRET: "s".repeat(32), APP_URL: "https://app.example.com", EMAIL_PROVIDER: "console" };
  assert.throws(() => loadConfig({ ...prod, PREVIEW_ORIGIN: "http://preview.example.net" }), (e: Error) => e instanceof ConfigError && /PREVIEW_ORIGIN must be https/.test(e.message) && /STORAGE_PROVIDER=local/.test(e.message));
});
