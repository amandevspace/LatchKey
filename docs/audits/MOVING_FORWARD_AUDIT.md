> Findings below describe the repository BEFORE the moving-forward pass. What was fixed is in `MOVING_FORWARD_IMPLEMENTATION_REPORT.md`.

# Moving-forward audit (before any changes in this pass)

Method: read the repository, ran the existing suite, and probed the real schema with SQL on PostgreSQL 17.10. Documentation claims were checked against behavior, not trusted.

## Current architecture (unchanged by this audit)
npm workspaces monorepo. `apps/api`: Express + TypeScript, `pg`, SQL-first migrations (001 schema, 002 hardening), argon2id auth, hashed sessions, lease-based email outbox, CSRF origin policy, progressive login throttle, `/health` and `/ready`. `packages/shared`: error codes and Zod validators. CI workflow, secret scan, `npm run verify`. PostgreSQL 17 only. No web app, no storage, no payments, no ads yet.

## Current phase
Phase 1 (foundation and auth) corrected; Phase 2 not started.

## Baseline (VERIFIED LOCALLY, this session)
`npm test` on PostgreSQL 17.10: 46 passed, 0 failed (auth 20, unit 8, schema 9, outbox 9).

## Phase 1 corrections: status
| Item | Status | Evidence |
|---|---|---|
| Migration checksum, missing and out-of-order detection on every startup path | VERIFIED FIXED | unit tests and process-level startup tests |
| `resource_versions` fully immutable | VERIFIED FIXED | schema test over 10 columns, DELETE, TRUNCATE |
| Docs match SQL-first, npm, PostgreSQL 17 | VERIFIED FIXED | grep: remaining Drizzle/pnpm mentions are labeled SUPERSEDED or historical |
| Outbox: no transaction during send, lease recovery | VERIFIED FIXED | outbox tests |
| CSRF policy, Host not trusted | VERIFIED FIXED | auth tests |
| `updated_at` by triggers | VERIFIED FIXED | schema test |
| `/ready`, admin bootstrap race | VERIFIED FIXED | tests |
| CI workflow | IMPLEMENTED, NOT ENVIRONMENT-VERIFIED | never executed on GitHub; steps run locally |
| Login throttling | PARTIALLY FIXED | see E below |
| Payment event idempotency (A) | NOT FIXED | key is a body hash; `provider_event_id` is nullable and not unique (probe: two rows with the same id accepted) |
| Provider order item id (B) | NOT FIXED | `order_items` has no such column |
| License snapshot (C) | NOT FIXED | no snapshot table; `licenses` rows are editable (probe: terms and `allows_resale` rewritten after the fact) |
| Entitlement invariants (D) | NOT FIXED | probes: a purchase entitlement carrying an `ad_reward_id` is accepted; an `ad_unlock` carrying an `order_item_id` is accepted; a purchase for resource B backed by an order item for resource A is accepted. (The first probe run showed two rejections, but those came from an unrelated duplicate-key collision, not from an invariant; re-probed with fresh rows.) |
| "Known device" naming and trust window (E) | PARTIALLY FIXED | the code tracks IP hashes only, but docs and comments say "known device"; the lookup has no session-validity condition, so any IP that ever created a session stays trusted forever |
| Trust proxy (F) | NOT FIXED | `app.set("trust proxy", 1)` is hard-coded; `req.ip` derivation is undocumented |
| Provenance integrity (G) | NOT FIXED | no lifecycle; probe: an approved record can be rewritten freely |

## Phase 2 prerequisites that do not exist yet
No resource publication state on versions; no `license_id`, validation report or publication state on `resource_versions`; no slug history; no preview store; no storage abstraction; no package validator in this repository (the old prototype's was not ported); no admin audit-log writer; no access-state calculation.

## Risks
1. Entitlements are the access source of truth, and today they can be written in contradictory shapes. Fix before anything writes them.
2. Payments (Phase 4) must rest on the provider's event id. Lemon Squeezy's documented webhook fields must be checked against recorded fixtures: if it offers no stable event id, an id derived from provider identifiers must be labeled as derived, not presented as the provider's.
3. Without a license snapshot, a later edit to a license silently changes what past buyers were granted.
4. IP-based throttling depends on a correct proxy setting; a wrong value either lets attackers spoof IPs or lumps every user into one IP.
5. Mutable provenance undermines the originality claim the product sells.
6. Previews are admin-supplied HTML/JS and must never run on an origin that can see cookies or the API.

## Recommended implementation order (followed in this pass)
1. Migration 003: integrity fixes A to D and G, plus Phase 2 schema (slug history, previews, version states, license on versions).
2. Config and code: E (IP terminology and session-validity), F (configurable trust proxy).
3. Phase 2 domain: shared types, storage interface (local, development only), package validator, access-state calculation, catalog, admin CRUD, provenance lifecycle, publish gate, preview origin.
4. Tests for every invariant; documentation sweep; final report.
