# Moving-forward implementation report

Pass covered: audit, Phase 1 integrity fixes (A to G), documentation sweep, and Phase 2 (the resource domain, API only). Phase 3 and later were not started.

## Status
```
PHASE 1 HARDENING:   COMPLETE (all seven items fixed and tested; the CI workflow itself has not run on GitHub)
PHASE 2:             PARTIAL. The domain, admin API, catalog, access state, publishing gate, package validation and preview origin are complete
                     and tested. There is no admin UI, no web app, and storage is a DEVELOPMENT-ONLY local provider (R2 and downloads are Phase 3)
SECURITY:            Security-reviewed foundation, implemented but externally unverified. No external review, no penetration test, no browser-level
                     test of the preview sandbox, no real proxy, no real email provider
PRODUCTION READINESS: NOT production-ready. Production configuration deliberately refuses to start (console mailer, local storage)
NEXT PRIORITY:       Phase 3: the R2 StorageProvider and the download endpoint (presigned URLs, 60 s) that reuses the existing access-state function
```

## Milestone 0: audit
**Changed:** added `docs/audits/MOVING_FORWARD_AUDIT.md`. **Why:** the prompt said not to trust documentation. The audit ran the suite (46 passing at baseline) and probed the real schema with SQL. **Findings:** items A, B, C, D, F, G were NOT FIXED and E was PARTIALLY FIXED; every earlier Phase 1 correction was VERIFIED FIXED. Two probes first looked like passing invariants but were rejected by an unrelated duplicate-key collision; they were re-probed and recorded accurately.

## Milestone 1: Phase 1 integrity (migration 003)
- **A. Payment event identity:** unique `(provider, provider_event_id)`, not null; body hash kept as `payload_sha256` (audit only); `event_id_source` is `provider` or `derived`. **Open:** which Lemon Squeezy field is the stable event id is unconfirmed until Phase 4 fixtures; if there is none, the id will be derived and labeled as such.
- **B. Provider order item id:** `provider_order_item_id`, unique per provider; `provider` kept consistent with the order by composite foreign key; many items per order.
- **C. License snapshots:** licenses immutable; `license_snapshots` (text, hash, granted terms) via `snapshot_license()`; order items and entitlements carry the snapshot; test shows a buyer keeps v1 terms after v2 exists.
- **D. Entitlement invariants:** explicit `scope`; one combined shape check; composite foreign key makes a purchase match its order item's resource and snapshot; revocation consistent. 12 impossible combinations tested.
- **E. Known IP:** terminology corrected; an IP counts only while it has a valid (not revoked, expired or idle) session for that account; tests for logout, expiry and idleness.
- **F. Trust proxy:** `TRUST_PROXY` (default `false`; hop counts, keywords, CIDRs; `true` rejected); `req.ip` derivation documented in `DEPLOYMENT.md`; tested with spoofed headers at 0, 1 and 2 hops.
- **G. Provenance:** `draft`, `reviewed`, `approved` with database-enforced transitions; approval needs every confirmation and all eight checklist items; approved rows immutable; audited amendments table; admin audit log append-only.
**Files:** `migrations/003_phase1_integrity.sql`, `src/config.ts`, `src/routes/auth.ts`, `src/auth/throttle.ts`, `src/app.ts`, `tests/integrity.test.ts`, `tests/proxy.test.ts`, edits to `tests/schema.test.ts`, `tests/auth.test.ts`.
**Tests run:** suite at 55 passing after this milestone.

## Milestone 2: Phase 2 resource domain (migration 004 and application code)
**Database:** `version_states` (one-way draft to published; the database refuses to publish a version without approved provenance and a license); `license_id` and `validation_report` on versions; resource publish guards (needs a published version, a license, a category, a date); `resource_slug_history` (slugs reserved forever); `resource_previews`; indexes.
**Application:**
- `resources/service.ts` (create, update with structural-field locking, rename, archive, restore, preview, categories, tags, licenses), `versions.ts`, `provenance.ts`, `publish.ts`, `catalog.ts`, `access.ts`, `package-validator.ts`.
- `routes/resources.ts` (public), `routes/admin.ts` (admin), `preview.ts` (separate origin), `storage/index.ts`, `deps.ts` (audit helper), shared schemas and the typed `AccessState`.
**Security impact:** admin bodies parsed only after the role check; no DELETE endpoints; every mutation audited in the same transaction; uploads validated without extraction and temp files always removed; previews isolated; catalog responses carry no code, preview HTML, storage keys or payment identifiers; premium code stays hidden until download (Phase 5).
**Dependencies added (with reasons):** `multer` 2.4 (multipart), `yauzl` 3 (ZIP reading without extraction), `@types` for both. No other.

## Tests
VERIFIED LOCALLY (PostgreSQL 17.10, embedded binary, Node 22, this environment):
```
npm run verify
  Tests: 99 passed, 0 failed
         access 6, auth 21, catalog 9, domain 5, integrity 5, outbox 9, package 8, preview 5, proxy 4, resources 11, schema 8, unit 8
  Typecheck: PASS    Build: PASS    Secret scan: PASS
npm audit --audit-level=high: exit 0 (one accepted LOW advisory: esbuild dev server file read on Windows; build tool, feature unused)
Clean-room `npm ci` in a copy of the repository: PASS (141 packages)
Compiled-server smoke test over real HTTP: migrate, boot, admin login, create category/tag/license/resource, upload a package,
  provenance review and approval, publish check, publish, public catalog, guest access state, preview served with its CSP,
  stored object present, admin password absent from logs: PASS
```
Highlights of what the tests prove: all 12 Phase 1 integrity cases; the database constraints are exercised against a real PostgreSQL, including 20-way parallel ad-claim and credit-spend races (one winner each); the publish gate lists exactly the missing items and nothing publishes until none remain; concurrent duplicate uploads yield one version and keep the winner's file; slug rename, redirect (308), reservation and archived behavior; access states for guest, user, buyer, admin and every premium state; license terms frozen per purchase; package attacks (traversal, absolute and backslash paths, encrypted, symlink, executables, duplicates, control characters, ratio bomb, oversize, bad manifest, missing files).

IMPLEMENTED BUT NOT ENVIRONMENT-VERIFIED:
- The GitHub Actions workflow (each step was run locally; the file was parsed, not executed by GitHub).
- The Docker `postgres:17` image (tests used the embedded 17.10 binary; same major version).
- Browser enforcement of the preview sandbox and CSP (verified as response headers only).
- `TRUST_PROXY` behind a real proxy (verified with spoofed headers against the app directly).
- Lemon Squeezy field semantics, R2, a real email provider, an ad network (none exist yet).

## Documentation changed
`ARCHITECTURE.md` (new Phase 2 section, ADR updates), `SCHEMA.md`, `API_CONTRACT.md`, `THREAT_MODEL.md` (status labels for Phase 2 controls), `DEPLOYMENT.md` (proxy table, preview origin), `README.md`, `.env.example`, `BUSINESS_RULES.md` (enforcement status per rule), `RESOURCE_CREATION.md` (what is now enforced). Earlier reports carry pointers marking them historical. A grep for Drizzle, pnpm, MongoDB, PostgreSQL 15/16/18 and "known device" finds only labeled historical or superseded mentions.

## Known limitations and risks
1. **No way to withdraw a published version.** Versions are immutable and publication is one-way. A security fix means a new version plus, if needed, archiving the resource. A withdraw mechanism needs a deliberate design.
2. **Package limits use the sizes an archive declares.** Nothing is extracted, so this is safe for the server, but customers extracting a crafted archive are not protected by these limits. Malware scanning is NOT IMPLEMENTED.
3. **Local storage is DEVELOPMENT ONLY.** Production config refuses it. The preview server shares the database pool (a read-only role is planned).
4. **Payment event identity** may have to be derived rather than provider-supplied (see A). Refund and partial-refund semantics are unverified until Phase 4.
5. **Ad verification** remains undecided (D5): the network must provide a signed server-to-server reward.
6. **Login throttle state is in process memory** (single instance), and per-IP request limits too.
7. **No admin UI and no web app.** The slug policy is implemented in the API; the Next.js route and sitemap are Phase 7. Search is basic (full-text plus prefix and tag match).
8. Admin-uploaded preview and code content is trusted to be original by process (human review), not by tooling.
9. The "known IP" exemption is shared by anyone behind the same IP.

## Recommended next phase
Phase 3: implement the R2 `StorageProvider` and `GET /resources/:id/download`: reuse `computeAccess`, presigned 60-second URLs, record `downloads` with the license snapshot, atomic credit spend for premium, and port the signed-URL and unauthorized/expired/wrong-user tests (acceptance tests 6 and 7). Before Phase 4, record real Lemon Squeezy test-mode webhooks as fixtures to settle the event-identity question.
