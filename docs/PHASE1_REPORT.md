> Superseded in part by `docs/PHASE1_IMPROVEMENT_REPORT.md` (corrections made after review: migration checksums, CSRF, outbox, throttling, PostgreSQL 17, CI).

# Phase 1 report: foundation and auth (production-oriented authentication foundation)

## Changed
Nothing from Phase 0 except two recorded deviations: (1) **SQL-first migrations instead of Drizzle** (ADR 3): `schema.sql` was already validated and Phase 1 touches four tables, so ORM schema duplication would only add drift risk. Revisit when the resource and order code arrives. (2) The Phase 0 schema is now `apps/api/migrations/001_init.sql`; migrations are authoritative from here.
## Added
npm-workspaces monorepo; `packages/shared`; `apps/api` (config with production guards, JSON logger with redaction, standard error handler, Postgres pool and transactions, migration runner, argon2id passwords, hashed sessions, auth routes, email outbox and mailer interface, admin bootstrap, `GET /api/admin/whoami` role guard); docker-compose; tsup build.
## Database
Migration runner: advisory-locked, per-migration transactions, checksum check (edited migrations rejected), boot refuses pending migrations when `AUTO_MIGRATE=false`. All 22 tables created from the validated schema, and the schema's rules are now tested on live PostgreSQL 18.
## API
`POST /api/auth/signup|login|logout|forgot-password|reset-password|verify-email|resend-verification`, `GET /api/auth/me`, `GET /api/health`, `GET /api/admin/whoami`.
## Security
argon2id (19 MiB, 2 passes); only SHA-256 of session and one-time tokens stored; sessions rotate on login, expire (30 days absolute, 14 idle), and are all revoked on password reset; login throttled per IP and per account (5 failures per 15 minutes); `forgot-password` always 202, with DB-side cap of 3 tokens per hour; unknown and disabled accounts take the same time and give the same message as a wrong password; Origin check for CSRF; request ids; redacted logs; reset links scrubbed from the outbox after sending; admin bootstrap requires a 12+ character password in production and never generates or logs one.
## Tests (26 passed, 3 consecutive full runs, against PostgreSQL 18.4 at the time; re-run on PostgreSQL 17 in the improvement pass)
Auth (16): validation and error shape, duplicate and 12-way parallel signup, argon2id and hashed tokens, marketing consent, login equivalence, disabled users, throttle, logout, expiry/idle/rotation, reset flow (single use, revokes sessions, raw token never stored), reset cap and expiry, email verification, outbox dedupe and scrubbing, admin guard, CSRF, error leaks, admin bootstrap. Unit (3): production config guards, log redaction, migration safety. Schema (7): every constraint claimed in Phase 0 (paid needs price, priced publish needs variant, immutable versions, entitlement shapes, one entitlement per order item, webhook and order uniqueness), plus the **20-way parallel ad claim and 20-way parallel credit spend**, each producing exactly one winner. A compiled build was smoke-tested (refuses pending migrations, migrates, boots, logs in the admin, no password in logs).
## Known limitations
No real email provider (STUB). Login throttle by account is in process memory (single instance). The 20-parallel tests prove the SQL; the HTTP-level acceptance tests 3 and 4 come with Phases 4 and 5. Forgot-password response time is not constant (DB work happens only for real accounts), a small enumeration signal bounded by the rate limit. No web app yet. Tests were run on PostgreSQL 18; docker-compose uses 17 (nothing version-specific is used, but run CI on 17).
## Decisions in force (defaults, change any time)
D1 premium resources may also be bought; D2 strict credit rule; D3 partial refund keeps access and flags review; D4 owners get every version; D5 ad network must supply a signed server-to-server reward; D6 email provider TBD. Phase 5 and Phase 4 depend on D5 and D3; Phase 1 needed none of them.
## Next phase
Phase 2: resources, versions metadata, categories, tags, licenses, catalog with pagination and search, admin CRUD with audit log, provenance checklist API, access-state calculation from entitlements, and the catalog and entitlement test suites.
