-- Phase 1 hardening. 001 is never edited once applied (checksums enforce this); changes arrive as new migrations.

-- 1. resource_versions are fully immutable: no UPDATE of any column, no DELETE, no TRUNCATE.
--    To change a released version, publish a new version number instead.
CREATE OR REPLACE FUNCTION forbid_version_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'resource_versions rows are immutable: publish a new version instead' USING ERRCODE = '55000';
END $$;
DROP TRIGGER resource_versions_immutable ON resource_versions;
CREATE TRIGGER resource_versions_immutable BEFORE UPDATE OR DELETE ON resource_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_version_mutation();
CREATE TRIGGER resource_versions_no_truncate BEFORE TRUNCATE ON resource_versions
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_version_mutation();

-- 2. updated_at is maintained by the database (one strategy, no application-side updates).
CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER resources_set_updated_at BEFORE UPDATE ON resources FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER orders_set_updated_at BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Email outbox leases: a claim is a short transaction; sending happens outside any transaction.
ALTER TABLE email_outbox
  ADD COLUMN claim_id uuid,
  ADD COLUMN locked_until timestamptz,
  ADD COLUMN processing_started_at timestamptz,
  ADD COLUMN last_error text,
  ADD COLUMN processed_at timestamptz,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_status_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_status_check CHECK (status IN ('pending','processing','sent','failed'));
CREATE INDEX email_outbox_due ON email_outbox (status, send_after);
