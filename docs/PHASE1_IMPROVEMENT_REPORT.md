> Historical. Several items below were corrected again in `docs/audits/MOVING_FORWARD_IMPLEMENTATION_REPORT.md` (known-IP wording and validity window, configurable proxy trust, payment event identity, entitlement invariants, license snapshots, provenance lifecycle).

# Phase 1 improvement report

## Status
**PASS WITH LIMITATIONS.** Every item in the correction list is implemented and tested locally on PostgreSQL 17.10. Two things are not independently verified: the GitHub Actions workflow has never run on GitHub (each of its steps was run locally and the YAML was parsed), and the email provider is still a development stub. Phase 2 may begin once you approve it.

## Fixed
1. **Migration checksums on every startup path.** One shared integrity check now backs auto-migrate, `npm run migrate`, the `AUTO_MIGRATE=false` boot check and `/ready`. It rejects modified (`MIGRATION_CHECKSUM_MISMATCH`), deleted (`MIGRATION_MISSING`) and out-of-order (`MIGRATION_OUT_OF_ORDER`) migrations, and returns only genuinely unapplied ones. Nothing is repaired.
2. **`resource_versions` fully immutable.** Any UPDATE (all ten columns tested, including a no-op update), DELETE and TRUNCATE are refused by trigger.
3. **Documentation drift.** Drizzle is marked SUPERSEDED; SQL-first migrations documented; pnpm replaced by npm workspaces; `schema.sql` removed from the docs so there is one schema (the migrations).
4. **One PostgreSQL major version: 17** in docker-compose, CI, docs, and a test that fails if the server major differs.
5. **Email outbox** no longer holds a transaction during sends (lease-based claim/send/finish).
6. **CSRF** matches its documentation (explicit categories, missing-Origin rule), and **Host-header trust removed**.
7. **Login throttling** is progressive backoff plus a known-IP-aware safety net instead of a hard lock; limits documented.
8. **Admin bootstrap** is advisory-locked and race-tested; refuses to adopt an existing non-admin email; production fails fast.
9. **`updated_at`** now uses one strategy (database triggers); application code no longer sets it.
10. **`/health` and `/ready`** added. **CI**, secret scan and `npm run verify` added.
11. Overclaiming language removed ("production-ready" became "production-oriented authentication foundation"); every control labeled IMPLEMENTED, PLANNED, NOT IMPLEMENTED or DEVELOPMENT ONLY.
12. `docs/product/BUSINESS_RULES.md` and `docs/product/RESOURCE_CREATION.md` written.

## Database
New migration `002_phase1_hardening.sql` (001 untouched, as its checksum requires): replaced immutability trigger (blocks UPDATE/DELETE) plus a TRUNCATE trigger; `set_updated_at()` triggers on `users`, `resources`, `orders`; `email_outbox` gains `claim_id`, `locked_until`, `processing_started_at`, `last_error`, `processed_at`, `created_at`, a `processing` status and a due-index.

## Authentication
Login throttle: free 3 failures, then 5s, 10s, 20s ... up to 15 minutes per (account, IP), with `Retry-After`; a correct password is also held during a delay. Per-account safety net: 25 failures in 15 minutes blocks unknown IPs but not IPs the account has logged in from. Per-IP limit raised to 60/15 min since backoff now does the guessing defence. Session, reset and verification behaviour unchanged.

## Security
Origin allowlist is exact-match on `APP_URL` plus `ALLOWED_ORIGINS` (normalized, validated at startup). Server-to-server prefixes (`/api/webhooks/`, `/api/ad/provider-callback`) are exempt and must authenticate themselves. Missing Origin is rejected when a session cookie is present or `Sec-Fetch-Site` is cross-site. Readiness responses reveal nothing about the database. Distributed throttling is documented as PLANNED; current state is single-process.

## Email
Claim (short statement, `SKIP LOCKED`, lease, claim id) then send outside any transaction then finish (only the current claim holder may). Crashed workers recover when the lease expires; each claim counts an attempt; after 5 the row is terminally `failed`; a crash on the final attempt is also marked `failed`. Documented semantics: **at-least-once**; a crash between send and recording can duplicate an email.

## CI
`.github/workflows/ci.yml`: `npm ci`, secret scan, typecheck, tests (PostgreSQL 17 service, includes migration, startup-failure and concurrency tests), build, `npm audit --audit-level=high`. **Not yet executed on GitHub.** Locally verified: clean-room `npm ci`, every step, the audit gate (exit 0). The secret scanner is a basic tripwire (verified to flag a planted secret and ignore the `.env.example` placeholder), not gitleaks.

## Tests
Executed locally on PostgreSQL 17.10, `npm run verify`, repeated runs all green:

```
Tests:     46 passed, 0 failed   (auth 20, unit 8, schema 9, outbox 9)
Typecheck: PASS
Build:     PASS
Secret scan: PASS
npm audit --audit-level=high: exit 0 (1 low advisory remains, below)
```
Verified: authentication, session rotation, logout, password reset, email verification, CSRF (7 cases), admin bootstrap (including 8 parallel starters), migration checksums, modified and deleted migration detection (also at process startup with exit code 1, both auto-migrate settings), concurrent database operations (parallel signup, migrations, ad claim, credit spend, outbox workers), outbox (normal, failure and retry, crash recovery, lease loss, duplicate workers, retry limit, no open transaction during send), error handling, log redaction, health and readiness.
Designed but not yet testable: everything in Phases 2 to 7, the HTTP-level versions of acceptance tests 3 and 4, and the GitHub Actions run.

## Documentation
Updated: `ARCHITECTURE.md`, `THREAT_MODEL.md` (rewritten with status labels), `DEPLOYMENT.md`, `API_CONTRACT.md`, `README.md`, `PHASE0_REPORT.md` (marked historical), `PHASE1_REPORT.md`. New: `architecture/SCHEMA.md`, `product/BUSINESS_RULES.md`, `product/RESOURCE_CREATION.md`, this report.

## Known limitations
- Email delivery is a console stub; production config refuses it, so production cannot start yet.
- Throttle state and per-IP limits are in process memory (single instance only).
- The CI workflow has not run on GitHub; tests ran against PostgreSQL 17.10 from an embedded binary, not the Docker image (same major version).
- One accepted low advisory: esbuild dev server file read on Windows (build tool only, feature unused). Forcing a patched esbuild into tsup produced an inconsistent install, so it was rolled back.
- Forgot-password timing differs slightly for real accounts (bounded by rate limits).
- Malware scanning, monitoring, automated backups and external security review are NOT IMPLEMENTED.
- Business rules BR-001 to BR-010 and BR-012 are documented but not yet enforced in HTTP code (BR-011 is enforced and tested).
- Open owner decisions D1 to D6 still use defaults.

## Phase 2 Readiness
Ready to start after your approval. Nothing from Phase 2 was started.
