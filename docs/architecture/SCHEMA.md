# Database schema

The authoritative schema is the ordered set of SQL migrations in `apps/api/migrations/`:

| Migration | Contents |
|---|---|
| `001_init.sql` | 22 tables in 001 (27 after 004): users, sessions, auth_tokens, licenses, categories, tags, resources, resource_tags, resource_versions, resource_provenance, checkout_intents, payment_events, orders, order_items, ad_sessions, ad_rewards, entitlements, downloads, subscribers, email_outbox, analytics_events, admin_audit_logs |
| `002_phase1_hardening.sql` | fully immutable `resource_versions` (no UPDATE, DELETE or TRUNCATE), `updated_at` triggers, email outbox lease columns |
| `003_phase1_integrity.sql` | payment events keyed by provider event id; provider order item ids; immutable licenses and license snapshots; explicit entitlement shape and cross-table consistency; provenance lifecycle, amendments; append-only audit log |
| `004_phase2_resources.sql` | version publication state and license on versions, publish guards, slug history, previews |

Applied migrations are never edited (checksums enforce this); changes are new numbered files. There is deliberately no second copy of the schema in the docs.

## Atomic operations the application must use

Each is covered by a concurrency test in `apps/api/tests/schema.test.ts` (20 parallel callers, exactly one winner).

```sql
-- 1) Ad claim:        UPDATE ad_sessions SET claimed = true, claimed_at = now()
--                      WHERE id = $1 AND user_id = $2 AND claimed = false AND expires_at > now();   -- rowCount must be 1
-- 2) Credit spend:    UPDATE entitlements SET download_credits = download_credits - 1
--                      WHERE id = $1 AND status = 'active' AND download_credits > 0 AND expires_at > now();  -- rowCount must be 1
-- 3) Webhook dedupe:  INSERT INTO payment_events (...) ON CONFLICT (provider, idempotency_key) DO NOTHING;     -- rowCount 0 = already seen
```
