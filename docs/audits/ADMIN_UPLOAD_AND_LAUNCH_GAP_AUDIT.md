# Admin upload and launch-gap audit

Method: the repository was inspected, each reported defect was reproduced with a test that FAILED before the fix, and claims in earlier documents were checked against the source rather than trusted.
Classification: **VERIFIED IMPLEMENTED** (works and is covered by tests that were run locally), **PARTIALLY IMPLEMENTED**, **MISSING**, **IMPLEMENTED BUT NOT VERIFIED** (code exists, but it has not been proven in the environment that matters).
"Verified in CI" is never claimed: the GitHub Actions workflow has not run.

## A. The ten issues named in the brief
| # | Issue | Found at the start | Status now |
|---|---|---|---|
| 1 | Access calculation `LIMIT 50` can drop a valid purchase | **Confirmed.** Two tests failed: with 100 newer ad entitlements an older purchase read as `purchase_required`, and a live premium unlock was missed | **VERIFIED IMPLEMENTED (fixed).** Purchase, live unlocks and the last expiry are queried separately with no row cap; tests with 100 and 60 extra entitlements pass |
| 2 | Publish checks run before the publication transaction | **Confirmed.** A race test showed a concurrent edit surfacing as a leaked constraint error (HTTP 400) instead of a clean refusal | **VERIFIED IMPLEMENTED (fixed).** Storage is checked first, then one transaction locks the resource, version and provenance rows and re-runs every database-dependent check. Concurrent edit, archive and double-publish tests pass (12 and 8 randomized iterations, plus a double publish yielding exactly one success) |
| 3 | Resource-level and version-level license consistency | **Confirmed missing.** A version could declare a different license than the page advertised, silently | **VERIFIED IMPLEMENTED (fixed).** Policy: the version's license is what a download grants; the resource's license is what is advertised; they must match, otherwise publishing needs explicit confirmation (`acceptLicenseChange`), which updates the advertised license and records both values in the audit log. Purchases keep an immutable license snapshot |
| 4 | Production object storage and secure downloads missing | **Confirmed.** Only a development-only local provider existed; no download endpoint | **IMPLEMENTED BUT NOT VERIFIED** against real Cloudflare R2. The R2/S3 provider and the download endpoint pass tests against a local S3-compatible test double that verifies AWS SigV4 signatures, the 60 s expiry and tampering. Local storage is refused in production |
| 5 | Next.js storefront and admin dashboard missing | **Confirmed.** No `apps/web` | **VERIFIED IMPLEMENTED locally** (typecheck, production build, and a 39-check smoke test through the web origin). No component-level or browser tests exist |
| 6 | Real payment webhook processing missing | **Confirmed** | **MISSING.** Schema and invariants exist (provider event id, order items, license snapshots); no webhook handler, no checkout. The UI shows purchase as unavailable. **NOT READY** |
| 7 | Real rewarded-ad verification missing | **Confirmed** | **MISSING.** Entitlement shape, credits and atomic spend exist; nothing creates an ad unlock. The UI shows unlock as unavailable. **NOT READY** |
| 8 | Production email provider missing | **Confirmed** | **MISSING.** Console mailer only; production configuration refuses it. **NOT READY** |
| 9 | Browser-level preview sandbox unverified | **Confirmed** | **IMPLEMENTED BUT NOT VERIFIED.** Header-level behavior is tested. A Playwright test exists (`e2e/`), is type-checked, and has never run (no browser was available). CI runs it non-blocking until it passes once |
| 10 | CI never demonstrated | **Confirmed** | **IMPLEMENTED BUT NOT VERIFIED.** Workflow updated (typecheck, tests, build, audit, stack smoke, browser job). Every step was run locally; GitHub has not run it |

## B. The remaining brief, requirement by requirement
| Requirement | Status |
|---|---|
| Public routes `/`, `/resources`, `/resources/[slug]`, `/login`, `/signup`, `/forgot-password`, `/account`, `/account/downloads`, `/pricing`, `/terms`, `/privacy` | VERIFIED IMPLEMENTED locally (smoke test fetches each). Also added `/reset-password` and `/verify-email` because the emailed links point there |
| Reusable components named in the brief (ResourceCard, Grid, Skeleton, ThumbnailPlaceholder, PreviewGallery, AccessBadge, EmptyState, Filters, Search, Pagination, Details, LicenseSummary) | VERIFIED IMPLEMENTED (build). Search lives inside `ResourceFilters`. Components are hand-written in the shadcn style because the shadcn CLI needs a registry host unreachable from the build environment |
| Placeholders clearly marked, never products | VERIFIED IMPLEMENTED. No demo records exist in the database; layout demos live only on `/dev/components`, which returns 404 in production, is noindex, and is not in the sitemap; empty catalogs show an empty state |
| Admin dashboard with real data, resource list, uploads, wizard | VERIFIED IMPLEMENTED locally. Every number is a query (tested against an empty database and a populated one) |
| Strict admin-only authorization, 401/403, role from the database, no client claims | VERIFIED IMPLEMENTED. Direct API tests cover every admin mutation for guests and users, including forged form fields, headers, query strings and cookies; demotion takes effect on the next request |
| Five-step upload wizard (details, package, validation, review, publish) with progress and recovery | IMPLEMENTED, type-checked and built; the underlying API calls are tested and smoke-tested. **The wizard UI itself has no automated browser test** |
| Third-party and attribution declarations in step 1 | PARTIALLY: they are captured in the provenance step, because provenance belongs to a version (which exists only after the upload) |
| Package validation incl. required files | VERIFIED IMPLEMENTED. PROVENANCE.md is recommended (warning), not required; the approved provenance record is what publishing requires |
| Draft by default; publish only when every check passes; version immutability; audit of who uploaded, reviewed, published, archived | VERIFIED IMPLEMENTED |
| Private storage, signed URLs ~60 s, no public object URLs | VERIFIED against the S3 test double; NOT against R2 |
| Download endpoint: auth, published, object exists, server-side entitlement, atomic credit spend, record, signed URL after authorization | VERIFIED IMPLEMENTED (incl. 20-way concurrency tests) |
| Entitlement invariants, payment event identity, provider line items, license snapshots, trust-proxy config, progressive throttling, provenance integrity | VERIFIED IMPLEMENTED (earlier passes, re-run in this pass; schema-level and API-level tests) |
| Upload/download security tests listed in the brief | VERIFIED IMPLEMENTED except: real-browser preview test (not run), GitHub Actions (not run) |
| Documentation set | Written in this pass (see the implementation report) |

## C. Defects found while building (not in the brief)
1. **Connection-pool exhaustion deadlock** in the download service: a denial was recorded through the pool while a transaction held a connection, hanging under 20 parallel requests. Fixed by throwing out of the transaction and recording afterward; the concurrency tests now pass.
2. **Next.js truncates proxied request bodies at 10 MB.** Uploads over 10 MB failed through the web origin. Fixed with `experimental.proxyClientMaxBodySize`; verified with a 20 MB upload.
3. **`next.config.ts` rewrites and headers are evaluated at build time.** The API address, preview origin and image CSP hosts must be set when building (documented; CI does so).
4. **Resource page threw on a relative URL** when the API was unreachable. Fixed and smoke-tested with the API stopped.
5. **Newly published advisories** against Next.js (critical), multer, express's body-parser and qs, and zod were found by `npm audit` and fixed by upgrades (Next 16.4.6, multer 2.5.0, express 4.22.3, zod 4.6.7). One low advisory (esbuild dev server on Windows, a build tool) remains.
6. The newer AWS SDK adds default checksums that R2 does not accept; disabled with `requestChecksumCalculation: "WHEN_REQUIRED"`.
