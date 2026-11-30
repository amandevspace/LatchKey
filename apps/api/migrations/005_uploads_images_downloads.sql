-- Milestone 3/4: upload attempts, resource images, download records and denials. Additive.

-- Every package upload attempt, accepted or rejected, for the admin dashboard and audits. Append-only.
CREATE TABLE upload_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid REFERENCES resources(id),
  admin_id uuid NOT NULL REFERENCES users(id),
  version text,
  filename text,
  byte_size bigint,
  outcome text NOT NULL CHECK (outcome IN ('accepted','rejected')),
  error_code text,
  problems jsonb NOT NULL DEFAULT '[]',
  version_id uuid REFERENCES resource_versions(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attempt_shape CHECK ((outcome = 'accepted') = (version_id IS NOT NULL))
);
CREATE INDEX upload_attempts_recent ON upload_attempts (created_at DESC);
CREATE TRIGGER upload_attempts_immutable BEFORE UPDATE OR DELETE ON upload_attempts FOR EACH ROW EXECUTE FUNCTION forbid_modification();
CREATE TRIGGER upload_attempts_no_truncate BEFORE TRUNCATE ON upload_attempts FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();

-- Thumbnail and gallery images. Stored in private object storage and served through short-lived signed redirects.
CREATE TABLE resource_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES resources(id),
  kind text NOT NULL CHECK (kind IN ('thumbnail','gallery')),
  position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  storage_key text NOT NULL UNIQUE,
  content_type text NOT NULL CHECK (content_type IN ('image/png','image/jpeg','image/webp')),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 2097152),
  sha256 text NOT NULL,
  alt text NOT NULL DEFAULT '' CHECK (length(alt) <= 200),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX resource_images_one_thumbnail ON resource_images (resource_id) WHERE kind = 'thumbnail';
CREATE INDEX resource_images_by_resource ON resource_images (resource_id, kind, position);

-- Downloads: one row per AUTHORIZED download. The access reason and credit spend are recorded, and consistent.
ALTER TABLE downloads
  ADD COLUMN idempotency_key text,
  ADD COLUMN credit_spent boolean NOT NULL DEFAULT false,
  ADD COLUMN access_reason text NOT NULL DEFAULT 'free' CHECK (access_reason IN ('free','purchase','ad_unlock','admin'));
ALTER TABLE downloads ADD CONSTRAINT download_credit_only_for_ad CHECK (NOT credit_spent OR access_reason = 'ad_unlock');
ALTER TABLE downloads ADD CONSTRAINT download_entitlement_matches_reason CHECK ((access_reason IN ('purchase','ad_unlock')) = (entitlement_id IS NOT NULL));
CREATE UNIQUE INDEX downloads_idempotency ON downloads (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX downloads_by_resource ON downloads (resource_id, created_at DESC);

-- Refused download attempts by signed-in users (guests get a 401 and no row). Append-only.
CREATE TABLE download_denials (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  resource_id uuid REFERENCES resources(id),
  reason text NOT NULL,
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER download_denials_immutable BEFORE UPDATE OR DELETE ON download_denials FOR EACH ROW EXECUTE FUNCTION forbid_modification();
CREATE TRIGGER download_denials_no_truncate BEFORE TRUNCATE ON download_denials FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();
