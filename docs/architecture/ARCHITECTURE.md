# Latchkey architecture (Phase 0)

Status: this is the single authoritative architecture. Phase 1 (foundation and auth) and Phase 2 (the resource domain, API only) are implemented and tested; storage delivery, payments, ads, dashboards and the web app are design. The earlier prototype (Express + SQLite + hash-routed SPA, a separate codebase) is only a behavior reference.

Supported toolchain: **Node.js 22 (>=20), npm workspaces (`npm install`, `npm test`, `npm run typecheck`, `npm run build`), PostgreSQL 17**. No pnpm, no ORM.

## 1. System

```
Browser ──> Next.js web (apps/web, Vercel)
              │  server components fetch from the API (SEO pages)
              │  /api/* is proxied (rewrite) to the API, so the browser stays same-origin
              ▼
           Express API (apps/api, persistent host)  ── business rules, auth, entitlements
              ├── PostgreSQL (managed)            ── source of truth
              ├── Cloudflare R2 (private bucket)  ── packages, preview bundles; presigned URLs only
              ├── Lemon Squeezy                   ── checkout + webhooks
              ├── AdProvider adapter              ── Mock (dev) | Production (one network, chosen later)
              └── Email provider                  ── via email_outbox
Preview bundles are served from a separate origin (previews.<domain>) inside sandboxed iframes.
```

## 2. Decisions (ADR summary)

| # | Decision | Why | Reversible? |
|---|---|---|---|
| 1 | Next.js proxies `/api/*` to the API (same-origin cookies) | Keeps `SameSite=Lax` cookies and a strict Origin-check CSRF model; no cross-site cookie config | Yes |
| 2 | **PostgreSQL 17 everywhere (the one supported major version): local dev (docker compose), CI, tests, staging, production.** No SQLite dialect | The money and concurrency rules (credit spend, ad claim, webhook dedupe) must be tested on the production engine. A test asserts the major version, so drift fails the build | Costly later |
| 3 | ~~Drizzle ORM + drizzle-kit migrations~~ **SUPERSEDED.** The project uses **SQL-first PostgreSQL migrations** (`apps/api/migrations/*.sql`) with the `pg` driver and Zod validators in `packages/shared` | The validated SQL is the source of truth; an ORM schema would duplicate it. The runner records a SHA-256 per migration and refuses modified, deleted or out-of-order history. Revisit only with a concrete need | Yes |
| 4 | UUID primary keys, integer minor-unit money | No enumeration; no float money | No |
| 5 | Entitlements are the only access source. No `premium` flag on users | Spec requirement; also makes refunds and expiry auditable | No |
| 6 | Strict credit rule: **every premium download authorization spends one credit** | Required by acceptance test 4. Replaces the prototype's "re-download of the same resource is free" rule, which would let 20 parallel requests for one resource all succeed | Yes, see D2 |
| 7 | argon2id for passwords | Prototype used Node's default scrypt parameters, weaker than current OWASP guidance | Yes |
| 8 | Uploads: API receives multipart (Multer 2.x) to a private temp directory, validates with yauzl **without extracting**, stores through a `StorageProvider`, records sha256, and always deletes the temp file | ZIP validation stays server-side; 50 MB cap. The only storage provider today is local disk, **DEVELOPMENT ONLY**; the R2 provider is Phase 3 | Yes |
| 9 | Previews: sandboxed iframe, no `allow-same-origin`, served from a separate origin | Uploaded code must never touch app cookies or APIs | No |
| 10 | Ads behind `AdProvider` (`startReward`, `verifyReward`, `handleCallback`) | Network can change. Production mode refuses to boot with the Mock provider | Yes |

## 3. Repository layout

```
apps/web/        Next.js App Router, TS, Tailwind v4, shadcn/ui (official CLI at Phase 7)
  app/ (resources/[slug], categories, dashboard, admin, sitemap.ts, robots.ts)  components/  lib/  hooks/
apps/api/src/
  routes/ controllers/ services/ middleware/ db/ auth/ payments/ ads/ storage/ resources/ users/ admin/ analytics/ email/
packages/shared/ types/ validators/ constants/   (access types, error codes, config defaults)
docs/ scripts/ tests/
```
Only two deployables (web, api). No other services.

## 4. Core flows

**Download** (`GET /api/resources/:id/download?version=`): authenticate, load published (or owned archived) resource, resolve version, find entitlements, then in one transaction: spend a credit if the only grant is `ad_unlock` (atomic UPDATE, rowCount 1), insert `downloads`, presign an R2 GET (60 s, bound to the object key and a `Content-Disposition` filename), return the URL. Credit spend and download row commit together.

**Purchase:** `POST /api/resources/:id/checkout` creates a `checkout_intents` row (expires in 24 h) and a Lemon Squeezy checkout with the intent id as custom data. Webhook: verify HMAC on the raw body, insert `payment_events` with `ON CONFLICT DO NOTHING`, map each order item's **provider variant id** to a resource, upsert `orders`/`order_items`, create one purchase entitlement per mapped item (unique `order_item_id`). Unknown variant: order recorded, nothing granted, admin alert. The intent identifies the buyer only; it never decides the resource.

**Refunds:** status comes from the order, not the event name. `refunded` (full) revokes the order's entitlements. `partial_refund` keeps access, stores `refunded_minor`, and flags the order for admin review (default policy, see D3). `fraudulent`/`failed`/`void` revoke. Unknown status: log, change nothing.

**Ad reward:** `POST /api/ad/start` creates a 5-minute `ad_sessions` row via the adapter. Reward is accepted only when the adapter returns a verified reward (Mock in dev only). Claim is the atomic UPDATE documented in `docs/architecture/SCHEMA.md`; then one transaction inserts `ad_rewards` and an `ad_unlock` entitlement (24 h, 3 credits, configurable `AD_UNLOCK_CREDITS`). `ad_rewards(provider, provider_reward_id)` is unique, so a provider replay cannot double-reward.

**Publishing a version:** upload, validate, store, create immutable `resource_versions` row, admin completes the eight-item provenance checklist (`resource_provenance`), then publishes. Publish is refused without provenance approval, LICENSE.md, README.md, THIRD_PARTY_ASSETS.md and manifest.json. Priced resources also need a Lemon Squeezy variant id (also enforced by a DB check).

## 4a. Cross-cutting rules (implemented in Phase 1)

**Migrations.** Authoritative schema = `apps/api/migrations/` (`docs/architecture/SCHEMA.md` lists it). Applied migrations are immutable: every startup path (auto-migrate, `npm run migrate`, boot check with `AUTO_MIGRATE=false`, `/ready`) verifies that each applied migration still exists with the same checksum (`MIGRATION_CHECKSUM_MISMATCH`, `MIGRATION_MISSING`, `MIGRATION_OUT_OF_ORDER`). Nothing is repaired automatically. Production does not auto-migrate; run `npm run migrate` as a release step.

**CSRF.** Three explicit categories (see `middleware/index.ts`): safe methods are unchecked; server-to-server endpoints (webhooks, ad-provider callbacks) are exempt from Origin checks and authenticate by signature or secret, never by cookie; browser state-changing requests must carry an Origin that exactly matches `APP_URL` or `ALLOWED_ORIGINS`. A request without Origin is rejected when a session cookie is attached or when `Sec-Fetch-Site` says cross-site, and allowed only for cookie-less non-browser callers. The Host header is never trusted as an origin.

**Email delivery semantics: at-least-once, not exactly-once.** The outbox claims rows with a short statement (`FOR UPDATE SKIP LOCKED`, lease and claim id), sends outside any transaction, then finishes with a short statement that only the current claim holder can perform. A crashed worker's lease expires and another worker retries. A crash after a successful send but before recording it can produce a duplicate email. Each claim counts as an attempt; after 5 attempts the row is terminally `failed`. Providers cannot offer more than this.

**Timestamps.** `updated_at` is maintained by database triggers on `users`, `resources` and `orders`; application code never sets it.

**Readiness.** `/health` (process alive) and `/ready` (database reachable, all migrations applied and unmodified) return only `{status}`; details go to server logs.

**Login throttling.** Progressive backoff per (account, IP) plus a high per-account safety net that exempts known IPs (IPs with a currently valid session for that account; not device trust); in-process today. See `docs/security/THREAT_MODEL.md`.

## 4b. Phase 2: the resource domain (implemented, API only)

**Separation of concepts.** `resource_type` (component, section, page, effect, animation, template, kit; extending it needs a migration) is independent of `access_type` (free, paid, premium). A premium resource may also carry a price (default D1).

**Immutability model.** `resource_versions` rows are fully immutable (any UPDATE, DELETE or TRUNCATE is refused). A version's lifecycle lives in a separate one-way row, `version_states`: `draft` then `published`, never back, and a published row cannot change. The database itself refuses to publish a version without approved provenance and a license, and refuses a published resource without a published version, a license, a category and a publication date. To change a release, publish a new version. A bad release cannot be withdrawn yet (NOT IMPLEMENTED); archive the resource or release a fixed version.

**Licenses.** License rows are immutable (a change is a new version of the license). When someone buys, a `license_snapshots` row freezes the exact text and granted terms, and the entitlement must carry that snapshot (enforced by a composite foreign key through the order item). Later license changes never reach existing purchases.

**Entitlements (explicit shape).** `purchase`: scope `resource`, resource, order item and license snapshot all required, no ad reward, no credits, no expiry. `ad_unlock`: scope `all_premium`, no resource, no order item, ad reward, credits and expiry required. A purchase must match its order item's resource and snapshot. Revoked status and `revoked_at` must agree.

**Payment identity (schema only).** `payment_events` is unique on `(provider, provider_event_id)`; the body hash is stored for audit. `event_id_source` records whether the id came from the provider or was derived. Which Lemon Squeezy field is the stable event id is confirmed in Phase 4 from recorded payloads. Orders hold many items (`provider_order_item_id`, unique per provider), so bundles and multi-item purchases fit.

**Access state.** One pure function (`resources/access.ts`) computes a typed `AccessState` from entitlements: `admin`, `unavailable`, `login_required`, `free`, `purchase_required`, `purchased`, `premium_locked`, `premium_unlocked`, `premium_out_of_credits`, `premium_expired`. Purchases outrank everything, including archived resources. Revoked entitlements are ignored. The client only displays the state (`canDownload` lives in the shared package). Download endpoints (Phase 3) will reuse this function.

**Slug policy.** Public URL is `/resources/[slug]`. Every slug a resource has ever had is reserved for it forever (trigger-enforced). Renaming redirects old slugs to the current one (API: HTTP 308 with `Location`) while the resource is published. Archived and draft resources return 404 to everyone except buyers and admins, with no redirect; their slugs are never reusable. Auto-generated slugs skip reserved ones. The Next.js route itself is Phase 7.

**Admin API.** Create and edit drafts, categories, tags, licenses, versions, provenance, preview, rename, archive and restore. No DELETE endpoint exists; archive is the removal. Structural fields (type, access type, price, framework, styling, language, license, Lemon Squeezy ids) change only while a resource is a draft; descriptive fields can change after publishing; archived resources are frozen. Every mutation writes an append-only `admin_audit_logs` row in the same transaction.

**Provenance lifecycle.** `draft`, then `reviewed`, then `approved`. Only drafts are editable; transitions freeze the content; approval requires every human confirmation and all eight checklist items. Approved provenance is immutable; corrections are append-only, reasoned, audited amendments.

**Publishing gate.** `GET .../publish-check` and `POST .../publish` evaluate 14 checks (metadata, resource type, access type, pricing, category, tags, package/version, license, storage object, manifest, README, LICENSE, THIRD_PARTY_ASSETS, validation, provenance) and refuse with the list of failures (`PUBLISH_BLOCKED`). Re-publishing an archived resource requires passing the gate again.

**Package validation** (`resources/package-validator.ts`, yauzl, nothing extracted): ZIP signature, 50 MB file size, 2000 entries, 50 MB per file and 200 MB total uncompressed, compression ratio, traversal/absolute/backslash paths, encrypted entries, symlinks, duplicate and control-character names, native executables, required root files (manifest.json, README.md, LICENSE.md, THIRD_PARTY_ASSETS.md, non-empty), manifest schema and agreement with the declared version and resource type. Limits use sizes the archive declares. Malware scanning is NOT IMPLEMENTED.

**Preview security.** Preview HTML is served only by a second Express app on a separate origin (`PREVIEW_ORIGIN`, config refuses it equal to the app origin), with `Content-Security-Policy: sandbox allow-scripts` plus `default-src 'none'`, `connect-src 'none'` and `frame-ancestors` limited to our origins, no cookies read or set, and public access only to published resources. Embed it as `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` without `allow-same-origin`. Session cookies are host-only. Recommended: a different registrable domain for the preview origin. Verified by header tests; browser enforcement has not been tested (no browser in the test environment).

**Proxy trust.** `TRUST_PROXY` is configurable (default `false`); see `docs/deployment/DEPLOYMENT.md`.

## 5. What is reused from the prototype

| Prototype module | Fate |
|---|---|
| Session token hashing, HttpOnly/SameSite cookies, Origin check | Keep the design; port to TS |
| scrypt hashing | Replace with argon2id |
| Webhook raw-body HMAC + variant mapping + idempotent orders | Keep the logic; add `payment_events`, `order_items`, refund states |
| Atomic ad claim, 5-min expiry, per-day cap | Keep; move to Postgres, add `ad_rewards` and the provider adapter |
| Credit model (3 per ad) | Keep; strict per-authorization spend (ADR 6) |
| yauzl ZIP validation (limits, ratio, executables, strict paths) | Keep; add README/THIRD_PARTY_ASSETS requirements |
| Signed local download tokens | Replace with R2 presigned URLs |
| Hash-routed SPA, local `storage/`, SQLite | Replaced by the monorepo design (Next.js, R2, Postgres 17); the prototype code is not part of this repository |
| 13 integration tests | Port as the seed of the new suite; add the ten acceptance tests |

## 6. Phase plan and gates

Each phase ends with passing tests and the report in the required format (Changed, Added, Database, API, Security, Tests, Known limitations, Next phase).
1 Foundation: DONE → 2 Resources (API): DONE → 3 Storage and signed downloads → 4 Payments → 5 Premium/ads → 6 Dashboards and analytics → 7 Next.js SEO frontend → 8 Launch hardening.
Phase 4 starts by recording real Lemon Squeezy test-mode webhook payloads as fixtures; field names (amounts, refund state, event ids) are confirmed against them, not assumed.

## 7. Implementation status labels (used in every report)

| Component | Target | Phase 0 status |
|---|---|---|
| Payments (Lemon Squeezy) | PRODUCTION | not started (schema and invariants only) |
| Storage (R2) | PRODUCTION | interface and DEVELOPMENT-ONLY local provider; R2 not started |
| Ad provider | PRODUCTION adapter for one network; Mock for dev | not started; network not chosen |
| Email | PRODUCTION via outbox | not started; provider not chosen |
| Analytics | first-party events table | not started |
