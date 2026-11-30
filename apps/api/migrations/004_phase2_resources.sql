-- Phase 2: the resource domain. Additive; 001 to 003 are untouched.

-- Versions stay fully immutable. Their lifecycle lives in a separate one-way table: draft -> published, never back.
ALTER TABLE resource_versions
  ADD COLUMN license_id uuid REFERENCES licenses(id),
  ADD COLUMN validation_report jsonb NOT NULL DEFAULT '{}';
ALTER TABLE resource_versions ADD CONSTRAINT version_has_license CHECK (license_id IS NOT NULL) NOT VALID; -- enforced for every new version
CREATE INDEX resource_versions_by_resource ON resource_versions (resource_id, created_at DESC);

CREATE TABLE version_states (
  version_id uuid PRIMARY KEY REFERENCES resource_versions(id),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','published')),
  published_at timestamptz,
  published_by uuid REFERENCES users(id),
  CONSTRAINT version_state_shape CHECK ((state = 'published') = (published_at IS NOT NULL AND published_by IS NOT NULL))
);
CREATE FUNCTION version_state_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'version_states rows cannot be deleted' USING ERRCODE = '55000'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN RAISE EXCEPTION 'a version starts as a draft' USING ERRCODE = '55000'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.version_id <> OLD.version_id THEN RAISE EXCEPTION 'version_states identity is immutable' USING ERRCODE = '55000'; END IF;
  IF OLD.state = 'published' THEN RAISE EXCEPTION 'a published version is immutable: release a new version instead' USING ERRCODE = '55000'; END IF;
  IF NEW.state = 'published' THEN
    IF NOT EXISTS (SELECT 1 FROM resource_provenance WHERE version_id = NEW.version_id AND state = 'approved') THEN
      RAISE EXCEPTION 'a version cannot be published without approved provenance' USING ERRCODE = '55000'; END IF;
    IF (SELECT license_id FROM resource_versions WHERE id = NEW.version_id) IS NULL THEN
      RAISE EXCEPTION 'a version cannot be published without a license' USING ERRCODE = '55000'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER version_states_guard BEFORE INSERT OR UPDATE OR DELETE ON version_states FOR EACH ROW EXECUTE FUNCTION version_state_guard();
CREATE TRIGGER version_states_no_truncate BEFORE TRUNCATE ON version_states FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();

-- A resource cannot be public unless it is complete and has at least one published version.
ALTER TABLE resources DROP COLUMN preview_key;
ALTER TABLE resources ADD CONSTRAINT published_resource_complete CHECK (status <> 'published' OR (published_at IS NOT NULL AND license_id IS NOT NULL AND category_id IS NOT NULL)) NOT VALID;
CREATE FUNCTION resource_publish_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'published' AND NOT EXISTS (
       SELECT 1 FROM version_states vs JOIN resource_versions v ON v.id = vs.version_id WHERE v.resource_id = NEW.id AND vs.state = 'published') THEN
    RAISE EXCEPTION 'a resource cannot be published without a published version' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER resources_publish_guard BEFORE INSERT OR UPDATE OF status ON resources FOR EACH ROW EXECUTE FUNCTION resource_publish_guard();

-- Slugs: every slug a resource has ever had is reserved for it forever (renames redirect, archived slugs are never reused).
CREATE TABLE resource_slug_history (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  resource_id uuid NOT NULL REFERENCES resources(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO resource_slug_history (slug, resource_id) SELECT slug, id FROM resources ON CONFLICT DO NOTHING;
CREATE TRIGGER resource_slug_history_immutable BEFORE UPDATE OR DELETE ON resource_slug_history FOR EACH ROW EXECUTE FUNCTION forbid_modification();
CREATE TRIGGER resource_slug_history_no_truncate BEFORE TRUNCATE ON resource_slug_history FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();
CREATE FUNCTION reserve_slug() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner uuid;
BEGIN
  INSERT INTO resource_slug_history (slug, resource_id) VALUES (NEW.slug, NEW.id) ON CONFLICT (slug) DO NOTHING;
  SELECT resource_id INTO owner FROM resource_slug_history WHERE slug = NEW.slug;
  IF owner <> NEW.id THEN RAISE EXCEPTION 'slug "%" is reserved by another resource', NEW.slug USING ERRCODE = '23505'; END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER resources_reserve_slug AFTER INSERT OR UPDATE OF slug ON resources FOR EACH ROW EXECUTE FUNCTION reserve_slug();

-- Preview documents (admin-supplied HTML). Served only from the separate preview origin, never from the API origin.
CREATE TABLE resource_previews (
  resource_id uuid PRIMARY KEY REFERENCES resources(id),
  html text NOT NULL CHECK (length(html) BETWEEN 1 AND 200000),
  html_sha256 text NOT NULL,
  updated_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX resource_tags_by_tag ON resource_tags (tag_id);
