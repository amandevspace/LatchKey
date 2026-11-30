-- Phase 1 integrity fixes. 001 and 002 are never edited; this is additive.
-- Generic append-only guard, reused by tables whose rows must never change once written.
CREATE FUNCTION forbid_modification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME USING ERRCODE = '55000'; END $$;

-- ===== A. Payment event identity is the provider's event id, not a body hash =====
-- The body hash stays for audit and integrity only. event_id_source says honestly whether the id came from the
-- provider or was derived from provider identifiers (Phase 4 confirms which Lemon Squeezy supports from recorded payloads).
UPDATE payment_events SET provider_event_id = 'legacy:' || id WHERE provider_event_id IS NULL;
ALTER TABLE payment_events RENAME COLUMN idempotency_key TO payload_sha256;
ALTER TABLE payment_events DROP CONSTRAINT payment_events_provider_idempotency_key_key;
ALTER TABLE payment_events ALTER COLUMN provider_event_id SET NOT NULL;
ALTER TABLE payment_events ADD COLUMN event_id_source text NOT NULL DEFAULT 'provider' CHECK (event_id_source IN ('provider','derived'));
ALTER TABLE payment_events ADD CONSTRAINT payment_events_provider_event_id_key UNIQUE (provider, provider_event_id);

-- ===== C. License terms: licenses are immutable and each purchase keeps an immutable snapshot =====
CREATE TRIGGER licenses_immutable BEFORE UPDATE OR DELETE ON licenses FOR EACH ROW EXECUTE FUNCTION forbid_modification();
CREATE TRIGGER licenses_no_truncate BEFORE TRUNCATE ON licenses FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();
CREATE TABLE license_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id uuid NOT NULL UNIQUE REFERENCES licenses(id),
  license_type text NOT NULL,
  license_version text NOT NULL,
  title text NOT NULL,
  body_markdown text NOT NULL,
  body_sha256 text NOT NULL,
  terms jsonb NOT NULL,                      -- the granted permissions: personal, commercial, client_projects, redistribution, resale, white_label
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER license_snapshots_immutable BEFORE UPDATE OR DELETE ON license_snapshots FOR EACH ROW EXECUTE FUNCTION forbid_modification();
CREATE TRIGGER license_snapshots_no_truncate BEFORE TRUNCATE ON license_snapshots FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();
CREATE FUNCTION snapshot_license(p_license_id uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE sid uuid;
BEGIN
  INSERT INTO license_snapshots (license_id, license_type, license_version, title, body_markdown, body_sha256, terms)
  SELECT id, license_type, version, title, body_markdown, encode(sha256(convert_to(body_markdown, 'UTF8')), 'hex'),
         jsonb_build_object('personal', allows_personal, 'commercial', allows_commercial, 'client_projects', allows_client_projects,
                            'redistribution', allows_redistribution, 'resale', allows_resale, 'white_label', allows_white_label)
  FROM licenses WHERE id = p_license_id ON CONFLICT (license_id) DO NOTHING;
  SELECT id INTO sid FROM license_snapshots WHERE license_id = p_license_id;
  IF sid IS NULL THEN RAISE EXCEPTION 'license % does not exist', p_license_id; END IF;
  RETURN sid;
END $$;
ALTER TABLE downloads ADD COLUMN license_snapshot_id uuid REFERENCES license_snapshots(id);

-- ===== B. Provider order item identity; one order can hold many items =====
ALTER TABLE orders ADD CONSTRAINT orders_id_provider_key UNIQUE (id, provider);
ALTER TABLE order_items ADD COLUMN provider text NOT NULL DEFAULT 'lemonsqueezy', ADD COLUMN provider_order_item_id text, ADD COLUMN license_snapshot_id uuid REFERENCES license_snapshots(id);
UPDATE order_items SET provider_order_item_id = 'legacy:' || id WHERE provider_order_item_id IS NULL;
ALTER TABLE order_items ALTER COLUMN provider_order_item_id SET NOT NULL;
ALTER TABLE order_items ADD CONSTRAINT order_items_provider_item_key UNIQUE (provider, provider_order_item_id);
ALTER TABLE order_items ADD CONSTRAINT order_items_order_provider_fk FOREIGN KEY (order_id, provider) REFERENCES orders (id, provider);
ALTER TABLE order_items ADD CONSTRAINT order_items_mapped_has_license CHECK (resource_id IS NULL OR license_snapshot_id IS NOT NULL);
ALTER TABLE order_items ADD CONSTRAINT order_items_grant_key UNIQUE (id, resource_id, license_snapshot_id);

-- ===== D. Entitlements: explicit scope and provenance; impossible combinations are rejected =====
ALTER TABLE entitlements ADD COLUMN scope text, ADD COLUMN license_snapshot_id uuid REFERENCES license_snapshots(id);
UPDATE entitlements SET scope = CASE source WHEN 'purchase' THEN 'resource' ELSE 'all_premium' END WHERE scope IS NULL;
ALTER TABLE entitlements ALTER COLUMN scope SET NOT NULL;
ALTER TABLE entitlements DROP CONSTRAINT purchase_shape, DROP CONSTRAINT ad_shape;
ALTER TABLE entitlements ADD CONSTRAINT entitlement_shape CHECK (
  (source = 'purchase'  AND scope = 'resource'    AND resource_id IS NOT NULL AND order_item_id IS NOT NULL AND license_snapshot_id IS NOT NULL
     AND ad_reward_id IS NULL AND download_credits IS NULL AND expires_at IS NULL)
  OR
  (source = 'ad_unlock' AND scope = 'all_premium' AND resource_id IS NULL AND order_item_id IS NULL AND license_snapshot_id IS NULL
     AND ad_reward_id IS NOT NULL AND download_credits IS NOT NULL AND expires_at IS NOT NULL));
ALTER TABLE entitlements ADD CONSTRAINT entitlement_revocation CHECK ((status = 'revoked') = (revoked_at IS NOT NULL));
-- A purchase must be backed by an order item for the SAME resource and the SAME license snapshot.
ALTER TABLE entitlements ADD CONSTRAINT entitlement_matches_order_item
  FOREIGN KEY (order_item_id, resource_id, license_snapshot_id) REFERENCES order_items (id, resource_id, license_snapshot_id);

-- ===== G. Provenance lifecycle: draft -> reviewed -> approved (approved is immutable; corrections are amendments) =====
ALTER TABLE resource_provenance
  ADD COLUMN state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','reviewed','approved')),
  ADD COLUMN reviewed_by uuid REFERENCES users(id), ADD COLUMN reviewed_at timestamptz,
  ADD COLUMN created_by uuid REFERENCES users(id), ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE resource_provenance ALTER COLUMN approved_by DROP NOT NULL, ALTER COLUMN approved_at DROP NOT NULL, ALTER COLUMN approved_at DROP DEFAULT;
UPDATE resource_provenance SET state = 'approved', reviewed_by = approved_by, reviewed_at = approved_at;
ALTER TABLE resource_provenance ADD CONSTRAINT provenance_state_shape CHECK (
  (state = 'draft'    AND reviewed_by IS NULL     AND reviewed_at IS NULL     AND approved_by IS NULL     AND approved_at IS NULL) OR
  (state = 'reviewed' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND approved_by IS NULL     AND approved_at IS NULL) OR
  (state = 'approved' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL));
ALTER TABLE resource_provenance ADD CONSTRAINT provenance_approval_requirements CHECK (state <> 'approved' OR (
  human_reviewed AND human_refined AND third_party_license_verified AND checklist @>
  '{"rights":true,"ai_output_reviewed":true,"substantially_refined_and_tested":true,"no_third_party_template_copied":true,"third_party_assets_documented":true,"redistribution_rights_compatible":true,"license_present":true,"third_party_assets_file_present":true}'::jsonb));
CREATE FUNCTION provenance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.state <> 'draft' THEN RAISE EXCEPTION 'reviewed or approved provenance cannot be deleted' USING ERRCODE = '55000'; END IF;
    RETURN OLD;
  END IF;
  IF NEW.id <> OLD.id OR NEW.version_id <> OLD.version_id THEN RAISE EXCEPTION 'provenance identity is immutable' USING ERRCODE = '55000'; END IF;
  IF OLD.state = 'approved' THEN RAISE EXCEPTION 'approved provenance is immutable: record an amendment instead' USING ERRCODE = '55000'; END IF;
  IF NEW.state = OLD.state THEN
    IF OLD.state <> 'draft' THEN RAISE EXCEPTION 'only draft provenance can be edited' USING ERRCODE = '55000'; END IF;
    RETURN NEW;
  END IF;
  IF (OLD.state, NEW.state) NOT IN (('draft','reviewed'), ('reviewed','approved'), ('reviewed','draft')) THEN
    RAISE EXCEPTION 'invalid provenance transition % -> %', OLD.state, NEW.state USING ERRCODE = '55000';
  END IF;
  IF (NEW.origin, NEW.human_reviewed, NEW.human_refined, NEW.third_party_assets, NEW.third_party_license_verified, NEW.checklist)
     IS DISTINCT FROM (OLD.origin, OLD.human_reviewed, OLD.human_refined, OLD.third_party_assets, OLD.third_party_license_verified, OLD.checklist) THEN
    RAISE EXCEPTION 'provenance content cannot change during a state transition' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER provenance_lifecycle BEFORE UPDATE OR DELETE ON resource_provenance FOR EACH ROW EXECUTE FUNCTION provenance_guard();
CREATE TABLE resource_provenance_amendments (   -- the only way to correct approved provenance; append-only
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provenance_id uuid NOT NULL REFERENCES resource_provenance(id),
  amended_by uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL CHECK (length(reason) >= 10),
  changes jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER provenance_amendments_immutable BEFORE UPDATE OR DELETE ON resource_provenance_amendments FOR EACH ROW EXECUTE FUNCTION forbid_modification();
CREATE TRIGGER provenance_amendments_no_truncate BEFORE TRUNCATE ON resource_provenance_amendments FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();

-- Administrative audit rows are append-only too.
CREATE TRIGGER admin_audit_logs_immutable BEFORE UPDATE OR DELETE ON admin_audit_logs FOR EACH ROW EXECUTE FUNCTION forbid_modification();
CREATE TRIGGER admin_audit_logs_no_truncate BEFORE TRUNCATE ON admin_audit_logs FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();
