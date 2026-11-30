# Deployment, environment, backup

Status labels: IMPLEMENTED / PLANNED / NOT IMPLEMENTED (see `docs/security/THREAT_MODEL.md`). Nothing in this document has been deployed yet.

## Topology
Web: Vercel (or any Next.js host). API: one persistent service (Render, Railway, Fly.io or VPS) with a health check. Database: managed **PostgreSQL 17** with point-in-time recovery (17 is the only supported major version; local dev, CI and tests use 17 too). Storage: Cloudflare R2, private bucket, plus a separate previews bucket/origin. Webhook URL: `https://<web-domain>/api/webhooks/lemonsqueezy` (proxied to the API; raw body preserved).

## How `req.ip` is derived (`TRUST_PROXY`)
Login throttling and session IP hashes use `req.ip`. Express derives it from `X-Forwarded-For` only as far as you tell it to trust the proxy chain.

| Setting | `req.ip` is | Use when |
|---|---|---|
| `false` (default) | the TCP peer; `X-Forwarded-For` is ignored | the API is reached directly, no reverse proxy |
| `1` | the rightmost `X-Forwarded-For` entry (the address your one proxy saw) | exactly one proxy in front, for example a platform load balancer or the Next.js rewrite |
| `N` | the Nth entry from the right | N proxies you operate, in a chain |
| `loopback`, `uniquelocal`, IPs or CIDRs | the first address not in the trusted set | proxies with known addresses |
| `true` | **rejected at startup** | never: it lets any client choose its own IP |

Entries left of the trusted ones are client-supplied and ignored. A wrong value fails in one of two ways: too low and every user shares the proxy's IP (throttling punishes everyone), too high and attackers choose their IP (throttling is bypassed). Confirm with the first real deployment by checking the `ip_hash` values in `sessions` differ per client. Not yet verified behind a real proxy.

## Preview origin
Serve previews from their own host (`PREVIEW_ORIGIN`, port `PREVIEW_PORT`), ideally under a different registrable domain than the app so no cookie scope or same-site relationship can exist. Never set a cookie `Domain` on the app. Embed with `sandbox="allow-scripts"` and no `allow-same-origin`.

## Environment variables
```
# API (server-only)
DATABASE_URL=            SESSION_SECRET=           ADMIN_EMAIL=         ADMIN_PASSWORD=   # 12+ chars; required in production
LEMONSQUEEZY_API_KEY=    LEMONSQUEEZY_WEBHOOK_SECRET=
TRUST_PROXY=false        PREVIEW_ORIGIN=https://previews.example.net   PREVIEW_PORT=4001
STORAGE_PROVIDER=local (DEVELOPMENT ONLY; production refuses it)   STORAGE_LOCAL_DIR=./storage-dev
R2_ACCOUNT_ID=  R2_ACCESS_KEY_ID=  R2_SECRET_ACCESS_KEY=  R2_BUCKET_NAME=  R2_PREVIEW_BUCKET_NAME=
AD_PROVIDER=mock|<network>   AD_PROVIDER_SECRET=   AD_UNLOCK_CREDITS=3   AD_UNLOCK_HOURS=24
EMAIL_PROVIDER_KEY=      APP_URL=                  NODE_ENV=production
# Web
NEXT_PUBLIC_APP_URL=     API_INTERNAL_URL=         # only the app URL is public; no secret ever uses NEXT_PUBLIC_
```
Startup refuses to run in production with `AD_PROVIDER=mock`, a missing admin password, or a missing webhook secret.

## Backup and recovery
Database: managed daily snapshots plus point-in-time recovery; a weekly `pg_dump` copied to a second provider; 30-day retention. Storage: R2 object versioning on, nightly sync to a second bucket in another account. Restore drill before launch and quarterly: restore DB to a scratch instance, run the integration suite's read-only checks, and verify that a sample of `resource_versions.checksum_sha256` values match restored objects. Order of recovery: database, storage, then replay missed webhooks from Lemon Squeezy (idempotent by design).

## Observability
Structured JSON logs with request id, user id, route, status, latency, provider event id, order id, resource id. Never log passwords, tokens, cookies, signatures, or full webhook bodies. Alerts: webhook failures, unknown-variant orders, 5xx rate, failed email sends, storage errors.

## Release procedure (IMPLEMENTED in code, not yet rehearsed)
1. CI green (`.github/workflows/ci.yml`: secret scan, typecheck, tests on PostgreSQL 17, build, audit).
2. `npm run migrate` against the target database. The API does not auto-migrate in production and refuses to start with pending, modified or missing migrations.
3. Deploy the API; point the platform health check at `GET /health` and the deploy gate at `GET /ready` (503 until the database answers and migrations are valid).
4. First admin: set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ characters) for the first boot only; the API refuses to start without them while no admin exists.
Production currently cannot start at all: `EMAIL_PROVIDER=console` is refused and no real provider exists yet.

## Status of operational items
Monitoring and alerting: NOT IMPLEMENTED. Automated backups: NOT IMPLEMENTED. Restore drill: NOT IMPLEMENTED. Distributed rate limiting: PLANNED (needed before running more than one API instance).
