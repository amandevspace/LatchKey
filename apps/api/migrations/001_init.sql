-- Latchkey production schema (PostgreSQL 15+). Phase 0 design. Money is integer minor units. Times are timestamptz.
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  email citext NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  marketing_opt_in boolean NOT NULL DEFAULT false,
  email_verified_at timestamptz,
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (                     -- only the SHA-256 of the cookie token is stored
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_agent text,
  ip_hash text
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE auth_tokens (                  -- email verification and password reset, hashed, single use
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE licenses (                     -- explicit, versioned license terms
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  license_type text NOT NULL,
  version text NOT NULL,
  title text NOT NULL,
  body_markdown text NOT NULL,
  allows_personal boolean NOT NULL DEFAULT true,
  allows_commercial boolean NOT NULL DEFAULT true,
  allows_client_projects boolean NOT NULL DEFAULT false,
  allows_redistribution boolean NOT NULL DEFAULT false,
  allows_resale boolean NOT NULL DEFAULT false,
  allows_white_label boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (license_type, version)
);
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  description text NOT NULL DEFAULT ''
);
CREATE TABLE tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL
);

CREATE TABLE resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text NOT NULL,
  short_description text NOT NULL DEFAULT '',
  long_description text NOT NULL DEFAULT '',
  resource_type text NOT NULL CHECK (resource_type IN ('component','section','page','effect','animation','template','kit')),
  category_id uuid REFERENCES categories(id),
  access_type text NOT NULL CHECK (access_type IN ('free','paid','premium')),
  price_minor integer NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  currency char(3) NOT NULL DEFAULT 'USD',
  framework text NOT NULL,
  styling text NOT NULL,
  language text NOT NULL DEFAULT 'typescript',
  thumbnail_url text,
  gallery_images jsonb NOT NULL DEFAULT '[]',
  demo_url text,
  figma_url text,
  github_url text,
  preview_key text,                         -- sandboxed preview bundle in object storage (served from a separate origin)
  code_preview text,                        -- shown only to users with access
  license_id uuid REFERENCES licenses(id),
  dependencies jsonb NOT NULL DEFAULT '{}',
  responsive boolean NOT NULL DEFAULT true,
  dark_mode boolean NOT NULL DEFAULT false,
  accessibility_status text NOT NULL DEFAULT 'untested' CHECK (accessibility_status IN ('untested','tested','audited')),
  featured boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  lemon_product_id text,
  lemon_variant_id text,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT paid_needs_price CHECK (access_type <> 'paid' OR price_minor > 0),
  CONSTRAINT priced_publish_needs_variant CHECK (status <> 'published' OR price_minor = 0 OR lemon_variant_id IS NOT NULL),
  CONSTRAINT free_has_no_price CHECK (access_type <> 'free' OR price_minor = 0)
);
CREATE UNIQUE INDEX resources_variant ON resources(lemon_variant_id) WHERE lemon_variant_id IS NOT NULL;
CREATE INDEX resources_catalog ON resources(status, access_type, featured, published_at DESC);
CREATE INDEX resources_search ON resources USING gin (to_tsvector('simple', title || ' ' || short_description));
CREATE TABLE resource_tags (
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (resource_id, tag_id)
);

CREATE TABLE resource_versions (            -- immutable once created
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES resources(id),
  version text NOT NULL CHECK (version ~ '^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$'),
  release_notes text NOT NULL DEFAULT '',
  package_storage_key text NOT NULL,
  manifest_storage_key text,
  manifest jsonb NOT NULL DEFAULT '{}',
  file_size bigint NOT NULL CHECK (file_size > 0),
  checksum_sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES users(id),
  UNIQUE (resource_id, version)
);
CREATE FUNCTION forbid_version_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'resource_versions rows are immutable'; END IF;
  IF NEW.version IS DISTINCT FROM OLD.version OR NEW.package_storage_key IS DISTINCT FROM OLD.package_storage_key
     OR NEW.checksum_sha256 IS DISTINCT FROM OLD.checksum_sha256 OR NEW.resource_id IS DISTINCT FROM OLD.resource_id THEN
    RAISE EXCEPTION 'resource_versions rows are immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER resource_versions_immutable BEFORE UPDATE OR DELETE ON resource_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_version_mutation();

CREATE TABLE resource_provenance (          -- required before a version can be published
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL UNIQUE REFERENCES resource_versions(id),
  origin text NOT NULL CHECK (origin IN ('ai_assisted_original','human_original')),
  human_reviewed boolean NOT NULL,
  human_refined boolean NOT NULL,
  third_party_assets jsonb NOT NULL DEFAULT '[]',   -- [{asset, source, license, license_url, redistribution_allowed, modification_allowed}]
  third_party_license_verified boolean NOT NULL,
  checklist jsonb NOT NULL,                          -- the eight publishing confirmations, each true
  approved_by uuid NOT NULL REFERENCES users(id),
  approved_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE checkout_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  resource_id uuid NOT NULL REFERENCES resources(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE TABLE payment_events (               -- every webhook delivery, for idempotency and audit
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'lemonsqueezy',
  idempotency_key text NOT NULL,            -- sha256(event_name || raw body); verify against recorded payload fixtures in Phase 4
  provider_event_id text,
  event_name text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  processing_status text NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received','processed','ignored','failed')),
  error text,
  UNIQUE (provider, idempotency_key)
);
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'lemonsqueezy',
  provider_order_id text NOT NULL,
  provider_customer_id text,
  order_number text,
  user_id uuid REFERENCES users(id),
  email citext,
  status text NOT NULL CHECK (status IN ('pending','paid','failed','void','partial_refund','refunded','fraudulent')),
  currency char(3) NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  amount_usd_minor bigint,
  refunded_minor bigint NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0),
  test_mode boolean NOT NULL DEFAULT false,
  intent_id uuid REFERENCES checkout_intents(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_order_id)
);
CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  resource_id uuid REFERENCES resources(id),          -- null when the variant is unknown (recorded, nothing granted)
  provider_product_id text,
  provider_variant_id text NOT NULL,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  amount_minor bigint NOT NULL DEFAULT 0
);

CREATE TABLE ad_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  provider text NOT NULL,
  provider_session_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  expires_at timestamptz NOT NULL,
  claimed boolean NOT NULL DEFAULT false,
  claimed_at timestamptz
);
CREATE TABLE ad_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  ad_session_id uuid NOT NULL UNIQUE REFERENCES ad_sessions(id),
  provider text NOT NULL,
  provider_reward_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_reward_id)
);
CREATE TABLE entitlements (                 -- the single source of truth for access
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  resource_id uuid REFERENCES resources(id),
  source text NOT NULL CHECK (source IN ('purchase','ad_unlock')),
  order_item_id uuid UNIQUE REFERENCES order_items(id),
  ad_reward_id uuid UNIQUE REFERENCES ad_rewards(id),
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  download_credits integer CHECK (download_credits >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchase_shape CHECK (source <> 'purchase' OR (resource_id IS NOT NULL AND order_item_id IS NOT NULL AND download_credits IS NULL AND expires_at IS NULL)),
  CONSTRAINT ad_shape CHECK (source <> 'ad_unlock' OR (resource_id IS NULL AND ad_reward_id IS NOT NULL AND download_credits IS NOT NULL AND expires_at IS NOT NULL))
);
CREATE INDEX entitlements_user ON entitlements(user_id, source, status);

CREATE TABLE downloads (                    -- one row per authorization; R2 presigned URLs can't report completion
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  resource_id uuid NOT NULL REFERENCES resources(id),
  version_id uuid NOT NULL REFERENCES resource_versions(id),
  entitlement_id uuid REFERENCES entitlements(id),
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX downloads_user ON downloads(user_id, created_at DESC);

CREATE TABLE subscribers (                  -- marketing only; never created implicitly by signup
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext NOT NULL UNIQUE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'signup_opt_in',
  created_at timestamptz NOT NULL DEFAULT now(),
  unsubscribed_at timestamptz
);
CREATE TABLE email_outbox (                 -- transactional email, deduplicated by dedupe_key
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL UNIQUE,
  to_email citext NOT NULL,
  template text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts integer NOT NULL DEFAULT 0,
  send_after timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE TABLE analytics_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (name IN ('resource_viewed','preview_opened','code_copied','download_started','checkout_started','purchase_completed','ad_started','ad_rewarded')),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  anon_id text,
  resource_id uuid REFERENCES resources(id) ON DELETE SET NULL,
  props jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX analytics_name_time ON analytics_events(name, created_at DESC);
CREATE TABLE admin_audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES users(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  before jsonb,
  after jsonb,
  request_id text,
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Atomic operations the application MUST use (each is tested under concurrency):
-- 1) Ad claim:        UPDATE ad_sessions SET claimed = true, claimed_at = now()
--                      WHERE id = $1 AND user_id = $2 AND claimed = false AND expires_at > now();   -- rowCount must be 1
-- 2) Credit spend:    UPDATE entitlements SET download_credits = download_credits - 1
--                      WHERE id = $1 AND status = 'active' AND download_credits > 0 AND expires_at > now();  -- rowCount must be 1
-- 3) Webhook dedupe:  INSERT INTO payment_events (...) ON CONFLICT (provider, idempotency_key) DO NOTHING;     -- rowCount 0 = already seen
