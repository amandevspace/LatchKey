# Latchkey platform

A production-oriented rebuild of the Latchkey marketplace, built phase by phase. The design is in `docs/`; start with `docs/architecture/ARCHITECTURE.md`.

**Status: Phase 1 (foundation and auth) and Phase 2 (resource domain, API only) complete and tested. This is not a marketplace yet and cannot run in production**: there is no real email provider, no private object storage (local disk is development-only), no downloads, payments, ads or web app.

## Toolchain
Node.js 22 (>=20), **npm workspaces**, **PostgreSQL 17** (the only supported major version). No pnpm, no ORM.

## Layout
```
apps/api/            Express + TypeScript API: auth, sessions, email outbox, migrations, health
  migrations/        authoritative SQL schema (SQL-first migrations)
  tests/             integration tests that run against real PostgreSQL 17
packages/shared/     error codes, Zod validators, shared types
docs/                architecture, API contract, security controls, deployment, business rules, phase reports
.github/workflows/   CI
scripts/             verify, secret-scan
```

## Local development
```
docker compose up -d                 # PostgreSQL 17
cp .env.example .env                 # set SESSION_SECRET (32+ chars); ADMIN_EMAIL and ADMIN_PASSWORD to create the first admin
npm install
npm run migrate
npm run dev:api                      # API http://localhost:4000, preview origin http://localhost:4001
```
## Checks
```
npm run typecheck
npm test                             # needs TEST_DATABASE_URL (an admin connection; tests create and drop throwaway databases)
npm run build
npm run verify                       # secret scan + typecheck + tests + build, with an honest summary
```
Production: migrations are never applied automatically. Run `npm run migrate` as a release step; the API refuses to start with pending, modified or missing migrations.

## Implementation status
| Component | Status |
|---|---|
| Authentication, sessions, password reset, email verification | IMPLEMENTED: production-oriented foundation, tested on PostgreSQL 17 |
| Email delivery | **DEVELOPMENT ONLY**: console mailer. Production config refuses it |
| Outbox, migrations, CSRF policy, throttling, health/ready, CI workflow | IMPLEMENTED (CI workflow not yet run on GitHub) |
| Resource domain: resources, immutable versions, categories, tags, licenses, provenance lifecycle, publishing gate, package validation, catalog and access state, admin API, preview origin | IMPLEMENTED and tested (API only; no admin UI or web app) |
| Storage | interface plus **DEVELOPMENT-ONLY** local provider; R2 and signed downloads NOT IMPLEMENTED (Phase 3) |
| Payments, ads, dashboards, web app | NOT IMPLEMENTED (Phases 4 to 7) |
