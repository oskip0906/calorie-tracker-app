-- Only the tracker can issue these reserved, digest-bound request names.
-- Keep refresh credentials out of storage. Each connection has one live digest.
CREATE TABLE api.mcp_refresh (
    grant_id uuid PRIMARY KEY REFERENCES api.agent_grants(id) ON DELETE CASCADE,
    user_id text NOT NULL,
    current_digest text NOT NULL UNIQUE CHECK (current_digest ~ '^[0-9a-f]{64}$'),
    previous_digest text CHECK (previous_digest ~ '^[0-9a-f]{64}$')
);
ALTER TABLE api.mcp_refresh ENABLE ROW LEVEL SECURITY;
ALTER TABLE api.mcp_refresh FORCE ROW LEVEL SECURITY;
CREATE POLICY refresh_read ON api.mcp_refresh FOR SELECT TO ah_calorie_tracker
    USING (user_id = (SELECT auth.subject())
           OR current_digest = (SELECT auth.token_digest())
           OR previous_digest = (SELECT auth.token_digest()));
CREATE POLICY refresh_init ON api.mcp_refresh FOR INSERT TO ah_calorie_tracker
    WITH CHECK (user_id = (SELECT auth.subject()) AND previous_digest IS NULL);
CREATE POLICY refresh_rotate ON api.mcp_refresh FOR UPDATE TO ah_calorie_tracker
    USING (current_digest = (SELECT auth.token_digest()))
    WITH CHECK (previous_digest = (SELECT auth.token_digest()) AND current_digest <> previous_digest);
CREATE POLICY refresh_revoke ON api.mcp_refresh FOR DELETE TO ah_calorie_tracker
    USING (user_id = (SELECT auth.subject()));

CREATE FUNCTION api.mcp_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
        DELETE FROM api.mcp_refresh WHERE grant_id = OLD.id;
    ELSIF OLD.user_id IS NULL AND OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL
          AND NEW.user_id = auth.subject() AND OLD.request_code = auth.request_code()
          AND OLD.client_name ~ '^M2:[0-9a-f]{10}:[0-9a-f]{64}:.+'
          AND split_part(OLD.client_name, ':', 2) = left(OLD.token_digest, 10) THEN
        INSERT INTO api.mcp_refresh (grant_id, user_id, current_digest)
        VALUES (OLD.id, NEW.user_id, split_part(OLD.client_name, ':', 3));
        NEW.client_name := substr(OLD.client_name, 80);
        -- The gateway requires a finite four-digit UTC year on the wire.
        NEW.expires_at := timestamptz '9999-12-31 23:59:59+00';
    END IF;
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION api.mcp_decision() FROM PUBLIC;
CREATE TRIGGER mcp_decision BEFORE UPDATE OF approved_at, revoked_at ON api.agent_grants
    FOR EACH ROW EXECUTE FUNCTION api.mcp_decision();

-- A short-lived pending request serializes concurrent exchanges through the
-- gateway. The digest comparison still rejects replay after pending cleanup.
CREATE FUNCTION api.mcp_rotate() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    IF NEW.client_name ~ '^MR2:[0-9a-f]{10}:[0-9a-f]{64}$'
       AND split_part(NEW.client_name, ':', 2) = left(NEW.token_digest, 10) THEN
        UPDATE api.mcp_refresh
           SET previous_digest = current_digest, current_digest = split_part(NEW.client_name, ':', 3)
         WHERE current_digest = NEW.token_digest;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Invalid refresh credential'
                USING ERRCODE = '23505', CONSTRAINT = 'mcp_refresh_token_digest';
        END IF;
    END IF;
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION api.mcp_rotate() FROM PUBLIC;
CREATE TRIGGER mcp_rotate BEFORE INSERT ON api.agent_grants
    FOR EACH ROW EXECUTE FUNCTION api.mcp_rotate();
