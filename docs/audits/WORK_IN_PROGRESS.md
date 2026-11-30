# Work in progress snapshot (not the final report)

This archive is a mid-task snapshot. The required final documents have NOT been written yet (see "Not done").

## Done and verified locally (PostgreSQL 17.10, Node 22)
- **Milestone 1** (backend fixes), each proven by a test that failed before the fix:
  access query no longer uses `LIMIT 50` (purchase and live premium unlock survive 100 newer ad entitlements); publishing re-checks inside one locked transaction (concurrent edit/archive/double publish tests); license policy (version license must match the advertised license, or the admin confirms with `acceptLicenseChange`, audited).
- **Milestones 3 and 4** (backend): migration `005`; storage interface with signed downloads, a development-only local provider, and an R2/S3 provider (tested against a local S3-compatible fake that verifies SigV4 signatures, 60 s expiry and tampering; NOT tested against real Cloudflare R2); image uploads (validated by content); upload-attempt log; download endpoint (`POST /api/resources/:slug/download`) with atomic premium credit spend, idempotency keys, rollback on failure; account, dashboard and integration-status endpoints.
- Backend test suite: 128 passed, 0 failed (last full run).
- **Milestone 2** (web): `apps/web` Next.js 16 app (storefront, catalog, detail, auth pages, account, pricing, legal placeholders, sitemap, robots, development-only layout demo page, admin dashboard, resource list, uploads page, five-step upload wizard). `tsc` passes and `next build` succeeds. A smoke test through the web proxy confirmed: public pages and empty states, guest and non-admin guards (UI and API: 401/403), admin login, admin dashboard rendering, cross-origin write rejected.

## Known problem found right at the end
- **Uploads larger than 10 MB fail through the Next.js proxy.** Next.js limits proxied request bodies to 10 MB by default (`middlewareClientMaxBodySize` in `next.config.ts`). The API itself accepts 50 MB. Fix not applied yet.
- `next.config.ts` `rewrites()` and `headers()` are evaluated at BUILD time: `API_INTERNAL_URL`, `PREVIEW_ORIGIN` and `IMAGE_CSP_SOURCES` must be set when running `next build`.

## Not done yet
- The rest of the end-to-end smoke test (publish through the proxy, catalog showing the new resource, download through the proxy) did not run because of the upload limit above.
- Root `npm run build` and CI do not build `apps/web` yet; `npm run verify` has not been rerun with the web app included.
- Required documents: `ADMIN_UPLOAD_AND_LAUNCH_GAP_AUDIT.md`, `RESOURCE_UPLOAD_WORKFLOW.md`, `UPLOAD_AND_DOWNLOAD_SECURITY.md`, `ADMIN_PUBLISHING_CHECKLIST.md`, `IMPLEMENTATION_REPORT.md`; update of older docs (API contract, threat model, README, deployment).
- Real-browser preview sandbox test (no browser available in the build environment; a CI-run Playwright test is still to be written).
- GitHub Actions has not run.
- Payments (Lemon Squeezy webhooks), rewarded ads and the email provider are NOT READY and unchanged. The web app shows purchase and ad unlock as unavailable and never fakes them.
- No resources are seeded. The catalog is empty until you upload and publish real ones.

## Update (second snapshot)
- Fixed: uploads over 10 MB through the Next.js proxy (`experimental.proxyClientMaxBodySize: "60mb"`); resource detail page no longer throws when the API is unreachable.
- Dependencies upgraded for newly published advisories: Next.js 16.4.6, multer 2.5.0, express 4.22.3 (body-parser, qs), zod 4.6.7. `npm audit --audit-level=high` exits 0 (one low esbuild advisory remains).
- Backend suite on the upgraded dependencies: 128 passed, 0 failed. `scripts/smoke-stack.sh` (real API + Next.js + PostgreSQL through the web origin): all 39 checks passed, including a 20 MB proxied upload, publish, catalog, byte-identical download, slug redirect and an API-outage check.
- Added `e2e/` (Playwright preview-isolation test). Written and type-checked; NOT executed (no browser available here).
- Still to do: CI changes, the five required documents, final `npm run verify`, final report.
