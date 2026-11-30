# API contract (v1, Phase 0)

Base path `/api`. JSON. Cookie session (`sid`, HttpOnly, SameSite=Lax, Secure in production). State-changing browser requests must carry an `Origin` equal to `APP_URL` or one of `ALLOWED_ORIGINS` (the Host header is never trusted). Webhook and ad-provider callback paths are exempt from Origin checks and authenticate by signature or secret. Server-side callers acting for a user must send `Origin: APP_URL`. Pagination: `?page=1&limit=24` (max 48) returning `{ items, page, limit, total, hasNext }`.

Error shape (every endpoint): `{ "error": { "code": "RESOURCE_NOT_FOUND", "message": "Resource not found." } }`.
Codes: `VALIDATION_FAILED 400`, `UNAUTHENTICATED 401`, `FORBIDDEN 403`, `RESOURCE_NOT_FOUND 404`, `CONFLICT 409`, `AD_SESSION_EXPIRED 410`, `AD_NOT_READY 425`, `RATE_LIMITED 429`, `NO_PREMIUM_CREDITS 403`, `SIGNATURE_INVALID 401`, `INTERNAL 500`. Implemented: all Auth endpoints, `/health`, `/ready`, and (Phase 2) the catalog and admin endpoints listed under "Implemented in Phase 2" below. Everything else (downloads, checkout, webhooks, ads, dashboards, analytics events) is the design target. Extra error codes: `RESOURCE_LOCKED 409`, `PUBLISH_BLOCKED 422` (details list each failed check), `INVALID_PACKAGE 422`.

### Implemented in Phase 2
Public: `GET /resources` (filters `q, category, tag, type, access, framework, featured, sort=new|title, page, limit<=48`), `GET /resources/:slug` (returns `resource`, server-computed `access`, `previewUrl`; 308 + `Location` for renamed slugs; 404 for draft or archived unless buyer/admin), `GET /categories`, `GET /tags`.
Admin (all require `role=admin`, parse bodies only after the role check, every mutation audit-logged, no DELETE exists): `GET|POST /admin/resources`, `GET|PATCH /admin/resources/:id`, `POST .../slug`, `POST .../archive`, `POST .../restore`, `PUT .../preview`, `POST .../versions` (multipart: `file`, `version`, `licenseId`, `releaseNotes`), `GET .../publish-check?versionId=`, `POST .../publish {versionId}`, `PUT /admin/versions/:id/provenance`, `POST .../provenance/review|approve|send-back|amendments`, `GET .../provenance`, `GET|POST /admin/categories`, `PATCH /admin/categories/:id`, `GET|POST /admin/tags`, `GET|POST /admin/licenses`, `GET /admin/audit-logs`.
Preview origin (separate server): `GET /preview/:slug`, `GET /health`. No stack traces, SQL, paths or provider messages in responses.

| Area | Method and path | Auth | Notes |
|---|---|---|---|
| Auth | `POST /auth/signup` `{name,email,password,marketingOptIn}` | none | 201; creates verify-email token via outbox; subscribes only if opted in |
| | `POST /auth/login` | none | per-IP and per-account throttle; rotates session |
| | `POST /auth/logout` | user | revokes session |
| | `GET /auth/me` | none | `{user|null}` |
| | `POST /auth/forgot-password` `{email}` | none | always 202 (no account enumeration) |
| | `POST /auth/reset-password` `{token,password}` | none | single use; revokes all sessions |
| | `POST /auth/verify-email` `{token}` | none | |
| Catalog | `GET /resources` | none | filters: `q, category, type, access, framework, tag, featured, sort`; no code, preview HTML, storage keys |
| | `GET /resources/:slug` | none | detail; `code` only when entitled; versions list; `access` state |
| | `GET /resources/:slug/preview` | none | returns preview bundle URL on the sandbox origin |
| | `GET /categories`, `GET /tags` | none | |
| Access | `GET /resources/:id/download?version=` | user | returns `{url, expiresAt}` (60 s presigned R2 URL); spends a credit when required |
| Purchase | `POST /resources/:id/checkout` | user | `{url}` Lemon Squeezy checkout; 409 if already owned |
| | `POST /webhooks/lemonsqueezy` | HMAC | raw body; 200 on duplicate; 401 invalid signature with no DB write |
| Ads | `POST /ad/start` | user | `{sessionId, provider, payload}`; 409 while credits remain; daily cap |
| | `POST /ad/verify` `{sessionId}` | user | atomic claim; returns `{expiresAt, credits}` |
| | `POST /ad/provider-callback` | provider auth | adapter-specific verification |
| Account | `GET /me/dashboard` | user | purchases, free downloads, premium state (credits, expiry), updates available |
| | `GET /me/downloads` | user | paginated history |
| | `PATCH /me` | user | name, marketing opt-in |
| Analytics | `POST /events` | none | allow-listed event names only |
| Admin (all require `role=admin`, all mutations audit-logged) | `GET|POST /admin/resources`, `PATCH /admin/resources/:id`, `POST /admin/resources/:id/archive` | admin | no hard delete of sold resources |
| | `POST /admin/resources/:id/versions` (multipart) | admin | validate, store, immutable version |
| | `POST /admin/versions/:id/provenance` | admin | eight-item checklist |
| | `POST /admin/resources/:id/publish` | admin | refused without provenance and required package files |
| | `GET /admin/orders|users|entitlements|downloads|ad-rewards|analytics|audit-logs` | admin | paginated |
| | `POST /admin/users/:id/disable` | admin | revokes sessions |
| | `POST /admin/entitlements/:id/revoke` | admin | reason required |
| Ops | `GET /health` (also `/api/health`) | none | liveness: `{status:"ok"}` |
| | `GET /ready` (also `/api/ready`) | none | `{status:"ready"}` or 503 `{status:"not_ready"}`: database reachable and all migrations applied and unmodified. No details in the body |

Sitemap and robots are served by the web app (`/sitemap.xml`, `/robots.txt`), generated from published resources and categories.
