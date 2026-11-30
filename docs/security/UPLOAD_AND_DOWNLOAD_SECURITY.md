# Upload, storage and download security

Status vocabulary: **VERIFIED LOCALLY** (an automated test or script that was run), **NOT VERIFIED EXTERNALLY** (needs a real provider, browser or deployment), **NOT IMPLEMENTED**. Nothing here is verified in CI: the workflow has not run.

## Authorization
- Every `/api/admin/*` route checks the session and then the administrator role **read from the database on every request**. Unauthenticated: 401. Authenticated non-admin: 403. Tests send forged `isAdmin`/`role` form fields, query parameters, headers and cookies and are still refused; demoting an admin takes effect on their next request. VERIFIED LOCALLY.
- Admin bodies and uploads are parsed only after the role check passes, so a guest or user cannot make the server read a large body or write a temp file (tested: nothing reached disk or storage). VERIFIED LOCALLY.
- Frontend hiding (admin links, pages) is cosmetic; the API enforces. The web layout also shows "Administrators only" to non-admins.
- CSRF: state-changing browser requests need an `Origin` matching `APP_URL` or `ALLOWED_ORIGINS`; a cookie without Origin is refused. Through the web proxy the browser's Origin is preserved (smoke-tested with a hostile Origin). VERIFIED LOCALLY.

## Uploads
| Control | Status |
|---|---|
| 50 MB limit enforced while streaming (multer to a private temp directory, never memory) | VERIFIED LOCALLY (51 MB rejected with 413 and recorded) |
| Real file-signature checks (ZIP signature; image content sniffing; names and declared types ignored) | VERIFIED LOCALLY |
| ZIP: entry count, per-file and total uncompressed size, compression ratio, traversal, absolute and backslash paths, encrypted entries, symlinks, duplicates, control characters, native executables, required files, manifest agreement | VERIFIED LOCALLY. Limits use the sizes the archive declares |
| Archives are read through the central directory only; nothing is extracted, so nothing can be written into an application directory | VERIFIED LOCALLY (traversal test leaves no files) |
| Temporary files removed on success and failure; stale temp files purged at startup | VERIFIED LOCALLY |
| No orphaned object or record on failure: storage write failure, database refusal after the write, concurrent duplicate upload (the loser never deletes the winner's file) | VERIFIED LOCALLY |
| Every attempt, accepted or rejected, is recorded with its reasons (append-only) | VERIFIED LOCALLY |
| Images: PNG/JPEG/WebP only, 2 MB, one object per image row, replaced objects removed | VERIFIED LOCALLY |
| Malware scanning | **NOT IMPLEMENTED** and not planned; the control is administrator review |
| Per-admin upload rate limit | PARTIAL: global per-IP API limit only |

## Private storage and signed delivery
- Objects are only readable through `presignGet`, created after authorization. The bare object URL is refused (tested against the S3 test double). Default expiry 60 seconds (`DOWNLOAD_URL_TTL_SECONDS`, 10 to 300).
- The R2 provider uses the AWS S3 client with path-style addressing and checksum calculation set to "when required" (R2 does not accept the SDK's newer default checksums). Streams from disk, never buffers.
- **VERIFIED LOCALLY against a test double** that checks SigV4 signatures, expiry, maximum lifetime, tampering (signature, lifetime, object path, response headers). **NOT VERIFIED against a real Cloudflare R2 bucket**: bucket privacy settings, CORS and R2's own signature handling must be tested on first deployment.
- Production refuses local storage, refuses to start when the configured store is unreachable, and `/ready` reports 503 during a storage outage; downloads return 503 `STORAGE_UNAVAILABLE`. There is no fallback to any other store. VERIFIED LOCALLY.
- A development-only local provider signs links with an HMAC and is mounted only outside production.

## Download authorization (`POST /api/resources/:slug/download`)
Order: authenticate (401 for guests); resolve resource and a **published** version; compute access from entitlements; check the object exists; then one transaction that spends a premium credit atomically, records the download (with the license snapshot) and creates the signed URL. Denials by signed-in users are recorded in `download_denials`.
- Nothing from the client is trusted: bodies with extra fields (access type, price, entitlement id, credits, expiry) are rejected; query parameters and headers are ignored. No signed URL is created before authorization (tested with a spy). VERIFIED LOCALLY.
- Free: any signed-in user. Paid: an active purchase entitlement (revoked or refunded access is refused). Premium: a live unlock with credits (unlocks never open paid resources). Archived resources stay downloadable by owners. Draft and unpublished versions are never downloadable. VERIFIED LOCALLY.
- **Credits cannot be double-spent.** One atomic `UPDATE ... WHERE credits > 0`, re-checked after any lock wait, taking from the soonest-expiring unlock. Tests: 20 parallel requests with one credit succeed exactly once; 10 requests with 3 credits succeed exactly 3 times; two unlocks and 12 requests succeed exactly twice; credits never go negative. VERIFIED LOCALLY.
- **Retries are safe.** `Idempotency-Key` returns a fresh link for the same authorization without spending again, including 8 parallel retries with one credit. A signing failure, a storage outage or a missing object rolls back the credit (tested). VERIFIED LOCALLY.
- A real defect found and fixed here: recording a denial through the pool while a transaction held a connection exhausted the pool under parallel load.
- The premium unlock itself (creating the entitlement through a rewarded ad) does **not exist**: **NOT IMPLEMENTED / NOT READY**. Credits can only be tested by inserting entitlements directly.

## Previews
Preview HTML runs only on a separate origin (`PREVIEW_ORIGIN`, refused if equal to an app origin) under `Content-Security-Policy: sandbox allow-scripts; default-src 'none'; connect-src 'none'; frame-ancestors <our origins>`, sets and reads no cookies, serves published resources only, and is embedded with `sandbox="allow-scripts"` and **no** `allow-same-origin`. Header behavior: VERIFIED LOCALLY. Actual browser enforcement: **NOT VERIFIED** (a Playwright test exists and has not run; CI runs it non-blocking).
**Cookies are not scoped by port.** On `localhost`, the browser sends the session cookie to every port, including the preview server (which ignores it). In production the preview origin must be a different host, ideally a different registrable domain, so that no cookie can be sent to it at all. The session cookie is host-only (no `Domain` attribute).

## Web proxy
The browser talks only to the Next.js origin; `/api/*` is proxied to the API. Next.js truncates proxied bodies at 10 MB unless `experimental.proxyClientMaxBodySize` is raised; it is set to 60 MB and a 20 MB upload was verified through the proxy. Rewrites and headers are baked in at build time, so `API_INTERNAL_URL`, `PREVIEW_ORIGIN` and `IMAGE_CSP_SOURCES` are build inputs. The production CSP keeps `'unsafe-inline'` for scripts (Next.js bootstrap scripts); nonce-based CSP is a documented hardening step.

## Not covered
Real R2 behavior, a real browser, a real proxy chain (`TRUST_PROXY` is tested with spoofed headers against the app only), load testing, an external security review, and the payment, ad and email integrations.
