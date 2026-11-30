> Historical record. Superseded where it disagrees with `docs/architecture/ARCHITECTURE.md` (pnpm and Drizzle were replaced by npm workspaces and SQL-first migrations).

# Phase 0 report

## Added
`docs/architecture/ARCHITECTURE.md`, the schema (22 tables; now `apps/api/migrations/001_init.sql`), `docs/api/API_CONTRACT.md`, `docs/security/THREAT_MODEL.md`, `docs/deployment/DEPLOYMENT.md`.
## Changed
Nothing; the prototype is untouched and used as the behavior reference.
## Database
Full Postgres schema: users, sessions, auth_tokens, licenses, categories, tags, resources, resource_tags, resource_versions (immutable by trigger), resource_provenance, checkout_intents, payment_events, orders, order_items, ad_sessions, ad_rewards, entitlements, downloads, subscribers, email_outbox, analytics_events, admin_audit_logs. Checks enforce: paid needs price, priced publish needs a variant, entitlement shapes, one entitlement per order item.
## API
Contract for ~45 endpoints with a single error format.
## Security
Threat model mapped to the ten acceptance tests.
## Tests
None yet (design phase). The schema was syntax-checked only; it has not been run against a live Postgres.
## Known limitations
Lemon Squeezy field names and refund-state semantics are unconfirmed until Phase 4 fixtures. No ad network is chosen. No email provider is chosen. `download_completed` cannot be observed with presigned URLs.
## Decisions needed (defaults apply if you don't answer, so Phase 1 is not blocked)
- **D1 Premium resources with a price:** default allows buying a premium resource permanently as well as ad-unlocking it.
- **D2 Credit rule:** default is strict, every authorization spends a credit (required by acceptance test 4). Alternative: re-downloading a resource you already took is free, but then test 4 must use 20 distinct resources.
- **D3 Partial refund:** default keeps access and flags the order for review. Alternative: revoke when refunded amount exceeds a percentage of the order.
- **D4 Update rights:** default is every version for owners. Alternative: 12 months of updates or current major only.
- **D5 Ad network:** must offer a signed server-to-server reward. Google Ad Manager rewarded web ads do not, so they cannot run in production mode.
- **D6 Email provider** (Resend, Postmark, SES) for verification and reset.
## Next phase
Phase 1: npm-workspaces monorepo, PostgreSQL 17 via docker compose, SQL-first migrations from this schema, argon2id auth with sessions, verify-email and reset flows (outbox), request-id logging, error handler, and the auth test suite against real Postgres.
