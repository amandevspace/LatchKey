# Security controls and threat model

Every control carries one honest status:
**IMPLEMENTED** = in the code and covered by an automated test that has been run. **PLANNED** = designed, not built (phase noted). **NOT IMPLEMENTED** = absent and not scheduled. **DEVELOPMENT ONLY** = works, but must not be used in production.
"Production-oriented" means designed for production; it does not mean launch-ready. Launch also needs a real email provider, deployment, monitoring, secrets management, infrastructure testing and an external security review.

## Phase 1 controls

| Control | Status | Notes and evidence |
|---|---|---|
| argon2id password hashing (19 MiB, 2 passes) | IMPLEMENTED | auth tests check hash format |
| Session tokens: random, only SHA-256 stored, HttpOnly, SameSite=Lax, Secure in production, 30-day absolute and 14-day idle expiry, rotation on login, revoke-all on password reset | IMPLEMENTED | auth tests |
| Email verification and password reset (hashed single-use tokens, no account enumeration, 3 reset tokens per hour) | IMPLEMENTED | auth tests. Response time for existing accounts is slightly longer (bounded by rate limits) |
| Email delivery to real inboxes | **DEVELOPMENT ONLY** (console mailer). Production config refuses it | no provider implemented (decision D6) |
| Email outbox: lease-based claims, retry with backoff, terminal failure, crash recovery, no transaction during send | IMPLEMENTED | outbox tests. Semantics are at-least-once |
| CSRF: explicit categories, exact Origin allowlist, Host not trusted, missing-Origin rule | IMPLEMENTED | auth tests |
| Per-IP request limits (express-rate-limit) | IMPLEMENTED, in process | disabled when `NODE_ENV=test` |
| Login throttling: progressive backoff per (account, IP) + per-account safety net with known-IP exemption | IMPLEMENTED, in process | unit and integration tests. **Single instance only**: state is lost on restart and not shared. Multi-instance needs PostgreSQL- or Redis-backed state behind the same interface (PLANNED before scaling out) |
| Tradeoff of the above | documented | An attacker cannot lock the owner out from another IP. A botnet that triggers the 25-failure safety net can make a *new* IP wait up to 15 minutes. A "known IP" is an IP that currently holds a valid (not revoked, expired or idle) session for that account; it is IP-based, not device trust, there is no permanent trusted list, and someone sharing that IP (office, carrier NAT) shares the exemption |
| Admin bootstrap: advisory-locked, never generates credentials, production fails fast | IMPLEMENTED | concurrency test with 8 parallel starters |
| Role checks on the server for admin routes | IMPLEMENTED | `/api/admin/whoami` and tests |
| Migration integrity (checksums, missing and out-of-order detection on every startup path) | IMPLEMENTED | unit tests and process-level startup tests |
| `resource_versions` immutability (all columns, DELETE, TRUNCATE) | IMPLEMENTED | schema tests |
| Webhook and payment idempotency constraints at the database | IMPLEMENTED (schema only) | the webhook handler itself is PLANNED (Phase 4) |
| Atomic ad claim and credit spend SQL | IMPLEMENTED (SQL proven under concurrency) | HTTP endpoints PLANNED (Phase 5) |
| Structured logs with redaction, request ids | IMPLEMENTED | unit test |
| Security headers (Helmet), JSON body size limit, standard error format without stack traces | IMPLEMENTED | auth tests |
| `/health` and `/ready` | IMPLEMENTED | tests |
| CI workflow (typecheck, tests on PostgreSQL 17, build, `npm audit --audit-level=high`, basic secret scan) | IMPLEMENTED as a workflow file | **not yet executed on GitHub**; each step was run locally. The secret scan is a basic tripwire, not gitleaks |
| Dependency audit | IMPLEMENTED (CI step and local run) | one accepted low advisory: esbuild dev server on Windows (build tool only, feature unused) |

## Phase 2 controls

| Control | Status | Notes and evidence |
|---|---|---|
| `TRUST_PROXY` configurable; `true` rejected; default `false` | IMPLEMENTED | config and header-spoofing tests. Not tested behind a real proxy |
| Package validation without extraction (signature, size, entry count, per-file and total size, ratio, traversal/absolute/backslash paths, encrypted, symlink, duplicates, native executables, required files, manifest agreement); temp files always removed; stale uploads purged at startup | IMPLEMENTED | package and upload tests. Limits use sizes the archive declares. **Malware scanning is NOT IMPLEMENTED** and not scheduled |
| Private storage interface | IMPLEMENTED as an interface; the only provider is local disk, **DEVELOPMENT ONLY** (production config refuses it). Signed delivery is PLANNED, Phase 3 |
| Sandboxed preview on a separate origin (CSP `sandbox allow-scripts`, `connect-src 'none'`, no cookies, strict frame-ancestors, published-only) | IMPLEMENTED at the HTTP header level | header tests. **Browser enforcement was not tested**, and the preview server uses the shared database pool (a read-only database role is PLANNED hardening) |
| Server-side access state from entitlements | IMPLEMENTED | pure-function and API tests; download enforcement PLANNED, Phase 3 |
| Immutable versions, one-way publication state, database-level publish guards | IMPLEMENTED | schema and domain tests |
| Immutable licenses and per-purchase license snapshots | IMPLEMENTED (schema; snapshot creation by the payment flow is Phase 4) | integrity tests |
| Entitlement shape and order-item consistency constraints | IMPLEMENTED | integrity tests |
| Provenance lifecycle and audited amendments | IMPLEMENTED | schema and API tests |
| Append-only admin audit log, written in the same transaction as each change | IMPLEMENTED | resource tests |
| Publishing gate (14 checks, server-side) | IMPLEMENTED | resource tests |
| Admin routes parse bodies only after the role check; no DELETE endpoints | IMPLEMENTED | authorization tests |

## Controls that are designed but NOT built yet

| Control | Status |
|---|---|
| Webhook HMAC verification, variant mapping, refund handling | PLANNED, Phase 4 |
| Private object storage with 60-second presigned URLs | PLANNED, Phase 3 |
| Real rewarded-ad verification | PLANNED, Phase 5; needs an ad network with a signed server-to-server reward (D5) |
| Production monitoring and alerting | NOT IMPLEMENTED (no monitoring is configured; logs go to stdout) |
| Automated backups and a rehearsed restore | NOT IMPLEMENTED (procedure documented in DEPLOYMENT.md) |
| Secrets management beyond environment variables | NOT IMPLEMENTED |
| External security review / penetration test | NOT IMPLEMENTED |

## Threat table (target design)

| Threat | Control | Status |
|---|---|---|
| Buyer tampers checkout data to get another resource | provider variant id decides the purchase; intent identifies the buyer only | PLANNED (Phase 4) |
| Forged or replayed webhook | HMAC on raw body, unique `payment_events` key, unique entitlement per order item | PLANNED (Phase 4); DB constraints IMPLEMENTED |
| Partial refund wrongly revokes access | status-driven policy (BR-009) | PLANNED (Phase 4) |
| Ad reward forged or double-claimed | provider-verified reward, atomic claim, unique reward id | PLANNED (Phase 5); atomic SQL IMPLEMENTED |
| One credit, many parallel downloads | atomic credit spend | PLANNED (Phase 5); atomic SQL IMPLEMENTED |
| Guessed or leaked ZIP URL | private bucket, short-lived presigned URLs | PLANNED (Phase 3) |
| Malicious ZIP (bomb, traversal, executables) | structural validation without extraction | PLANNED (Phase 3) |
| Uploaded preview code steals the session | sandboxed iframe on a separate origin | PLANNED |
| Brute-force or credential stuffing | argon2id, progressive throttling, rate limits | IMPLEMENTED (single instance) |
| Session theft from a database leak | only token hashes stored | IMPLEMENTED |
| Admin escalation | server-side role checks | IMPLEMENTED (guard); admin features PLANNED |
