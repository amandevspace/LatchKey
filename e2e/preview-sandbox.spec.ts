import fs from "node:fs";
import { expect, test, type APIRequestContext } from "@playwright/test";

/**
 * REAL-BROWSER check of preview isolation. It needs a running stack (API, web, preview origin) and an administrator account:
 *   E2E_WEB_URL (default http://localhost:3000), E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, E2E_PACKAGE_ZIP (a valid resource package).
 * STATUS: written but NOT executed in the environment that produced it (no browser was available there). It runs in CI.
 */
const WEB = process.env.E2E_WEB_URL ?? "http://localhost:3000", EMAIL = process.env.E2E_ADMIN_EMAIL, PASSWORD = process.env.E2E_ADMIN_PASSWORD, ZIP = process.env.E2E_PACKAGE_ZIP;
test.skip(!EMAIL || !PASSWORD || !ZIP, "E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD and E2E_PACKAGE_ZIP are required");

// Runs INSIDE the preview document. It tries everything a hostile preview might try and records what the browser allowed.
const PROBE = `<!doctype html><html><body><script>
(async () => {
  const r = {}, t = (k, f) => { try { r[k] = 'allowed:' + String(f()); } catch (e) { r[k] = 'blocked:' + e.name; } };
  t('cookie', () => document.cookie); t('localStorage', () => localStorage.length); t('sessionStorage', () => sessionStorage.length);
  t('parentDocument', () => window.parent.document.title); t('origin', () => location.origin);
  t('topNavigation', () => { window.top.location.href = 'https://example.invalid/hijacked'; return 'attempted'; });
  try { const x = await fetch(${JSON.stringify(WEB)} + '/api/auth/me', { credentials: 'include' }); r.fetchApi = 'allowed:' + x.status; } catch (e) { r.fetchApi = 'blocked:' + e.name; }
  try { const x = new XMLHttpRequest(); x.open('GET', ${JSON.stringify(WEB)} + '/api/auth/me'); x.withCredentials = true; r.xhr = await new Promise((ok) => { x.onload = () => ok('allowed:' + x.status); x.onerror = () => ok('blocked:error'); x.send(); }); } catch (e) { r.xhr = 'blocked:' + e.name; }
  document.body.setAttribute('data-result', JSON.stringify(r));
})();
</script></body></html>`;

async function ok(res: Awaited<ReturnType<APIRequestContext["post"]>>, what: string): Promise<any> { expect(res.ok(), `${what}: ${res.status()} ${await res.text()}`).toBeTruthy(); return res.json(); }
async function publishWithProbe(request: APIRequestContext) {
  const h = { origin: WEB }, id = `${Date.now()}`;
  await ok(await request.post("/api/auth/login", { headers: h, data: { email: EMAIL, password: PASSWORD } }), "login");
  const post = (path: string, data: unknown) => request.post(`/api/admin${path}`, { headers: h, data });
  const cat = (await ok(await post("/categories", { slug: `e2e-${id}`, name: "E2E" }), "category")).id, tag = (await ok(await post("/tags", { slug: `e2e-${id}`, name: "E2E" }), "tag")).id;
  const lic = (await ok(await post("/licenses", { licenseType: "e2e", version: id, title: "E2E license", bodyMarkdown: "A license that exists only for the browser test run." }), "license")).id;
  const res = (await ok(await post("/resources", { title: `Preview Probe ${id}`, shortDescription: "Browser test of preview isolation.", longDescription: "This resource exists only to test preview isolation.", resourceType: "component", accessType: "free", categoryId: cat, tagIds: [tag], licenseId: lic }), "resource")).resource;
  await ok(await request.put(`/api/admin/resources/${res.id}/preview`, { headers: h, data: { html: PROBE } }), "preview");
  const up = await request.post(`/api/admin/resources/${res.id}/versions`, { headers: h, multipart: { version: "1.0.0", licenseId: lic, releaseNotes: "e2e", file: { name: "package.zip", mimeType: "application/zip", buffer: fs.readFileSync(ZIP!) } } });
  const vid = (await ok(up, "upload")).versionId, P = `/versions/${vid}/provenance`, ck = Object.fromEntries(["rights", "ai_output_reviewed", "substantially_refined_and_tested", "no_third_party_template_copied", "third_party_assets_documented", "redistribution_rights_compatible", "license_present", "third_party_assets_file_present"].map((k) => [k, true]));
  await ok(await request.put(`/api/admin${P}`, { headers: h, data: { origin: "human_original", humanReviewed: true, humanRefined: true, thirdPartyAssets: [], thirdPartyLicenseVerified: true, checklist: ck } }), "provenance");
  await ok(await post(`${P}/review`, {}), "review"); await ok(await post(`${P}/approve`, {}), "approve"); await ok(await post(`/resources/${res.id}/publish`, { versionId: vid }), "publish");
  return res.slug as string;
}
const BLOCKED = ["cookie", "localStorage", "sessionStorage", "parentDocument"] as const;

test("preview code cannot reach cookies, storage, the parent page, the API, or navigate the top window", async ({ page, request, context }) => {
  const slug = await publishWithProbe(request);
  await page.goto("/login"); await page.getByLabel("Email").fill(EMAIL!); await page.getByLabel("Password").fill(PASSWORD!); await page.getByRole("button", { name: "Sign in" }).click(); await page.waitForURL(/\/account/);
  expect((await context.cookies()).some((c) => c.name === "sid")).toBeTruthy(); // the browser really holds a session cookie while the preview runs
  await page.goto(`/resources/${slug}`);
  const iframe = page.locator('iframe[title^="Live preview"]'); await expect(iframe).toHaveAttribute("sandbox", "allow-scripts"); // never allow-same-origin
  const frame = page.frameLocator('iframe[title^="Live preview"]'); await expect(frame.locator("body[data-result]")).toBeAttached({ timeout: 15_000 });
  const r = JSON.parse((await frame.locator("body").getAttribute("data-result"))!);
  for (const k of BLOCKED) expect(r[k], k).toMatch(/^blocked:/);
  expect(r.origin).toBe("allowed:null"); // an opaque origin, not the preview host and certainly not the app
  expect(r.fetchApi).toMatch(/^blocked:/); expect(r.xhr).toMatch(/^blocked:/); // CSP connect-src 'none'
  expect(new URL(page.url()).pathname).toBe(`/resources/${slug}`); // top navigation was refused
});
test("opening the preview URL directly is sandboxed too (CSP sandbox gives it an opaque origin)", async ({ page, request }) => {
  const slug = await publishWithProbe(request), detail = await request.get(`/api/resources/${slug}`), previewUrl = (await detail.json()).resource.previewUrl as string;
  const resp = await page.goto(previewUrl); expect(resp!.headers()["content-security-policy"]).toContain("sandbox allow-scripts"); expect(resp!.headers()["set-cookie"]).toBeUndefined();
  await page.waitForSelector("body[data-result]"); const r = JSON.parse((await page.locator("body").getAttribute("data-result"))!);
  for (const k of BLOCKED.filter((k) => k !== "parentDocument")) expect(r[k], k).toMatch(/^blocked:/);
  expect(r.origin).toBe("allowed:null"); expect(r.fetchApi).toMatch(/^blocked:/);
});
