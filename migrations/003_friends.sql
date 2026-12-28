-- A username can be retired or reclaimed by its original owner, never reassigned.
-- The browser cannot list handles. Only exact matches inside the action trigger
-- and the two participants of a relationship can resolve another person's name.
-- Uncorrelated auth subqueries evaluate the signed identity once per statement.
CREATE TABLE api.friend_names (
    name text PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9_]{2,23}$'),
    member text NOT NULL REFERENCES api.profiles,
    zone text -- NULL marks a retired name
);
CREATE UNIQUE INDEX current_name ON api.friend_names(member) WHERE zone IS NOT NULL;

-- A pair has at most one live state. Acceptance changes that state in place.
-- Deletion destroys the capability. A later request always gets a fresh ID.
CREATE TABLE api.friend_pairs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sender text NOT NULL REFERENCES api.profiles,
    recipient text NOT NULL REFERENCES api.profiles,
    state text NOT NULL CHECK (state IN ('pending','friends','blocked')),
    -- Keep the name the blocker saw, even when the peer has no active name.
    blocked_name text REFERENCES api.friend_names(name),
    CHECK ((state = 'blocked') = (blocked_name IS NOT NULL)),
    CHECK (sender <> recipient)
);
CREATE UNIQUE INDEX one_pair ON api.friend_pairs(least(sender,recipient),greatest(sender,recipient));
CREATE POLICY participants ON api.friend_pairs FOR SELECT TO ah_calorie_tracker
    USING ((SELECT auth.token_digest()) IS NULL AND (SELECT auth.subject()) IN (sender,recipient)
           AND (state <> 'blocked' OR sender = (SELECT auth.subject()) OR pg_trigger_depth() > 0));
CREATE POLICY request ON api.friend_pairs FOR INSERT TO ah_calorie_tracker
    WITH CHECK (sender = (SELECT auth.subject()) AND (SELECT auth.token_digest()) IS NULL AND pg_trigger_depth() > 0);
-- UPDATE visibility is needed for the history reader's FOR SHARE.
CREATE POLICY transition ON api.friend_pairs FOR UPDATE TO ah_calorie_tracker
    USING ((SELECT auth.token_digest()) IS NULL AND (SELECT auth.subject()) IN (sender,recipient))
    WITH CHECK ((SELECT auth.token_digest()) IS NULL AND (SELECT auth.subject()) IN (sender,recipient) AND pg_trigger_depth() > 0);
CREATE POLICY disconnect ON api.friend_pairs FOR DELETE TO ah_calorie_tracker
    USING ((SELECT auth.token_digest()) IS NULL AND (SELECT auth.subject()) IN (sender,recipient)
           AND (state <> 'blocked' OR sender = (SELECT auth.subject())));

CREATE POLICY connected ON api.friend_names FOR SELECT TO ah_calorie_tracker
    USING ((SELECT auth.token_digest()) IS NULL AND (pg_trigger_depth() > 0 OR
        (zone IS NOT NULL AND (member = (SELECT auth.subject()) OR EXISTS (
            SELECT FROM api.friend_pairs p WHERE member IN (p.sender,p.recipient)
        )))));
CREATE POLICY register ON api.friend_names FOR INSERT TO ah_calorie_tracker
    WITH CHECK (member = (SELECT auth.subject()) AND (SELECT auth.token_digest()) IS NULL AND pg_trigger_depth() > 0);
CREATE POLICY rename ON api.friend_names FOR UPDATE TO ah_calorie_tracker
    USING (member = (SELECT auth.subject()) AND (SELECT auth.token_digest()) IS NULL AND pg_trigger_depth() > 0)
    WITH CHECK (member = (SELECT auth.subject()) AND (SELECT auth.token_digest()) IS NULL AND pg_trigger_depth() > 0);

CREATE FUNCTION api.friend_allowed(a text, b text, audience jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
    SELECT CASE WHEN audience = '"all"'::jsonb THEN true
        WHEN jsonb_typeof(audience) = 'array' THEN
            audience ? encode(sha256(convert_to(a,'UTF8')),'hex') AND
            audience ? encode(sha256(convert_to(b,'UTF8')),'hex')
        ELSE false END
$$;
REVOKE ALL ON FUNCTION api.friend_allowed(text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.friend_allowed(text,text,jsonb) TO ah_calorie_tracker;

-- Hub keeps profiles and meals strictly owner-only. Maintain one redacted
-- row per enrolled meal, including agent saves. No notes, labels, daily sums
-- or per-friend copies. Deletions cascade even at the storage cap.
CREATE TABLE api.friend_entries (
    source uuid PRIMARY KEY REFERENCES api.meals ON DELETE CASCADE,
    publisher text NOT NULL REFERENCES api.profiles,
    occurred_at timestamptz NOT NULL,
    items jsonb, kcal numeric NOT NULL, goal integer
);
CREATE INDEX friend_week ON api.friend_entries(publisher,occurred_at DESC,source DESC);
CREATE UNIQUE INDEX friend_goal ON api.friend_entries(publisher) WHERE goal IS NOT NULL;
CREATE POLICY maintain ON api.friend_entries TO ah_calorie_tracker
    USING (publisher = (SELECT auth.subject()) AND pg_trigger_depth() > 0)
    WITH CHECK (publisher = (SELECT auth.subject()) AND pg_trigger_depth() > 0);
CREATE POLICY mutual ON api.friend_entries FOR SELECT TO ah_calorie_tracker
    USING ((SELECT auth.token_digest()) IS NULL AND publisher <> (SELECT auth.subject()) AND publisher IN (
        SELECT CASE WHEN sender = (SELECT auth.subject()) THEN recipient ELSE sender END
        FROM api.friend_pairs WHERE state = 'friends'
    ));

-- Separate membership marker so a journal trigger (including agent saves)
-- never needs to inspect usernames or the graph.
-- The version binds confirmation to one enrollment AND name. Never reuse
-- a version, even when the same person reclaims the exact same username.
CREATE TABLE api.friend_members (
    member text PRIMARY KEY REFERENCES api.profiles,
    version uuid NOT NULL DEFAULT gen_random_uuid()
);
CREATE POLICY enrolled ON api.friend_members FOR SELECT TO ah_calorie_tracker
    USING (member = (SELECT auth.subject()) AND ((SELECT auth.token_digest()) IS NULL OR pg_trigger_depth() > 0));
CREATE POLICY enroll ON api.friend_members FOR INSERT TO ah_calorie_tracker
    WITH CHECK (member = (SELECT auth.subject()) AND (SELECT auth.token_digest()) IS NULL AND pg_trigger_depth() > 0);

CREATE POLICY rotate ON api.friend_members FOR UPDATE TO ah_calorie_tracker
    USING (member = (SELECT auth.subject()) AND (SELECT auth.token_digest()) IS NULL AND pg_trigger_depth() > 0);
CREATE POLICY leave_friends ON api.friend_members FOR DELETE TO ah_calorie_tracker
    USING (member = (SELECT auth.subject()) AND (SELECT auth.token_digest()) IS NULL);

-- The disconnect transaction already holds the graph lock. Wait for journal
-- writers (including agents) on the same profile lock as enrollment. The
-- subsequent statements see their commits. Later writers see no membership.
-- Pair deletion drains authorized history readers before removing copies.
CREATE FUNCTION api.friend_leave() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM FROM api.profiles WHERE user_id = OLD.member FOR UPDATE;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    DELETE FROM api.friend_pairs WHERE OLD.member IN (sender,recipient) AND state <> 'blocked';
    UPDATE api.friend_names SET zone = NULL WHERE member = OLD.member AND zone IS NOT NULL;
    DELETE FROM api.friend_entries WHERE publisher = OLD.member;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION api.friend_leave() FROM PUBLIC;
CREATE TRIGGER friend_leave AFTER DELETE ON api.friend_members FOR EACH ROW EXECUTE FUNCTION api.friend_leave();

CREATE FUNCTION api.friend_items(items jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
    SELECT jsonb_agg(jsonb_build_object('food',i->'food','portion',i->'portion','kcal',i->'kcal'))
    FROM jsonb_array_elements(items) i
$$;
REVOKE ALL ON FUNCTION api.friend_items(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.friend_items(jsonb) TO ah_calorie_tracker;

CREATE FUNCTION api.friend_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    IF TG_TABLE_NAME = 'profiles' THEN
        UPDATE api.friend_names SET zone = NEW.timezone WHERE member = NEW.user_id AND zone IS NOT NULL;
    ELSIF EXISTS (SELECT FROM api.friend_members WHERE member = NEW.user_id) THEN
        INSERT INTO api.friend_entries(source,publisher,occurred_at,items,kcal,goal)
        VALUES (NEW.id,NEW.user_id,NEW.occurred_at,
            CASE WHEN NEW.daily_goal_kcal IS NULL THEN api.friend_items(NEW.items) END,
            NEW.total_kcal,NEW.daily_goal_kcal)
        ON CONFLICT(source) DO UPDATE SET occurred_at = EXCLUDED.occurred_at,
            items = EXCLUDED.items, kcal = EXCLUDED.kcal, goal = EXCLUDED.goal;
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION api.friend_sync() FROM PUBLIC;
CREATE TRIGGER sync_entry AFTER INSERT OR UPDATE ON api.meals
    FOR EACH ROW EXECUTE FUNCTION api.friend_sync();
CREATE TRIGGER sync_zone AFTER UPDATE OF timezone ON api.profiles
    FOR EACH ROW WHEN (OLD.timezone IS DISTINCT FROM NEW.timezone) EXECUTE FUNCTION api.friend_sync();

-- Failed exact matches and name collisions count too. Keep only short-lived
-- attempt records, without searched names, audience or identity payloads.
CREATE TABLE api.friend_actions (
    actor text DEFAULT auth.subject() REFERENCES api.profiles, op uuid,
    kind text NOT NULL, args jsonb, made timestamptz NOT NULL DEFAULT clock_timestamp(),
    applied boolean NOT NULL DEFAULT false, PRIMARY KEY(actor,op)
);
CREATE POLICY own_action ON api.friend_actions FOR SELECT TO ah_calorie_tracker
    USING (actor = (SELECT auth.subject()) AND (SELECT auth.token_digest()) IS NULL);
CREATE POLICY expire ON api.friend_actions FOR DELETE TO ah_calorie_tracker
    USING (actor = (SELECT auth.subject()) AND (SELECT auth.token_digest()) IS NULL AND pg_trigger_depth() > 0);
CREATE POLICY act ON api.friend_actions FOR INSERT TO ah_calorie_tracker
    WITH CHECK (actor = (SELECT auth.subject()) AND (SELECT auth.token_digest()) IS NULL AND args IS NULL);

CREATE FUNCTION api.friend_act() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
    me text := auth.subject();
    a jsonb := NEW.args;
    handle text := a->>'name';
    current_name text;
    peer text;
    z text;
BEGIN
    IF me IS NULL OR auth.token_digest() IS NOT NULL OR NEW.actor IS DISTINCT FROM me THEN
        RAISE insufficient_privilege;
    END IF;
    -- Reject invalid direct SQL parameters before graph contention, profile
    -- locks or backfill. JSON booleans such as true also stringify as handles.
    IF NEW.kind IN ('username','request') AND
        (jsonb_typeof(a->'name') IS DISTINCT FROM 'string' OR handle !~ '^[a-z][a-z0-9_]{2,23}$') THEN
        RAISE check_violation;
    END IF;
    IF api.friend_allowed(me,me,a->'audience') IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
    -- Serialize sparse graph changes, including opposite requests and renames.
    -- The journal never takes this lock.
    PERFORM pg_advisory_xact_lock(693003);
    NEW.args := NULL;
    NEW.applied := false;
    NEW.made := clock_timestamp();
    DELETE FROM api.friend_actions WHERE actor = me AND made <= NEW.made - interval '24 hours';
    -- The primary key is checked only after this trigger, so refuse a used ID before the copy.
    IF NEW.kind IN ('username','request') THEN
        IF NEW.op IS NULL THEN RAISE not_null_violation; END IF;
        IF EXISTS (SELECT FROM api.friend_actions WHERE actor = me AND op = NEW.op) THEN RAISE unique_violation; END IF;
    END IF;
    IF NEW.kind IN ('username','request') AND
        (SELECT count(*) FROM api.friend_actions WHERE actor = me AND kind = NEW.kind) >= 10 THEN
        RAISE EXCEPTION 'Limited' USING ERRCODE = '25006';
    END IF;
    SELECT name INTO current_name FROM api.friend_names WHERE member = me AND zone IS NOT NULL;
    IF NEW.kind = 'username' THEN
        IF current_name IS DISTINCT FROM a->>'previous' OR
            EXISTS (SELECT FROM api.friend_names WHERE name = handle AND member <> me) THEN RETURN NEW; END IF;
        IF current_name IS DISTINCT FROM handle THEN
            -- Same profile lock as Hub creates/edits. KEY SHARE orders the
            -- one-time backfill against concurrent deletes without a delete hook.
            SELECT timezone INTO STRICT z FROM api.profiles WHERE user_id = me FOR UPDATE;
            IF current_name IS NULL THEN
                INSERT INTO api.friend_members(member) VALUES(me);
                INSERT INTO api.friend_entries(source,publisher,occurred_at,items,kcal,goal)
                SELECT id,me,occurred_at,CASE WHEN daily_goal_kcal IS NULL THEN api.friend_items(items) END,
                    total_kcal,daily_goal_kcal FROM api.meals WHERE user_id = me FOR KEY SHARE;
            ELSE
                UPDATE api.friend_members SET version = gen_random_uuid() WHERE member = me;
                DELETE FROM api.friend_pairs WHERE state = 'pending' AND me IN (sender,recipient);
                UPDATE api.friend_names SET zone = NULL WHERE member = me AND zone IS NOT NULL;
            END IF;
            INSERT INTO api.friend_names VALUES(handle,me,z)
            ON CONFLICT(name) DO UPDATE SET zone = EXCLUDED.zone;
        END IF;
    ELSIF NEW.kind = 'request' THEN
        IF current_name IS NULL OR current_name IS DISTINCT FROM a->>'from' THEN RETURN NEW; END IF;
        SELECT member INTO peer FROM api.friend_names WHERE name = handle AND zone IS NOT NULL;
        IF peer IS NULL OR peer = me OR NOT api.friend_allowed(me,peer,a->'audience') THEN RETURN NEW; END IF;
        INSERT INTO api.friend_pairs(sender,recipient,state) VALUES(me,peer,'pending') ON CONFLICT DO NOTHING;
        IF NOT FOUND THEN RETURN NEW; END IF;
    ELSIF NEW.kind = 'accept' THEN
        UPDATE api.friend_pairs SET state = 'friends'
        WHERE id = (a->>'id')::uuid AND recipient = me AND state = 'pending'
            AND api.friend_allowed(sender,recipient,a->'audience');
        IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    ELSIF NEW.kind = 'block' THEN
        UPDATE api.friend_pairs SET state = 'blocked', id = gen_random_uuid(), sender = me,
            blocked_name = (SELECT name FROM api.friend_names
                WHERE member = CASE WHEN sender = me THEN recipient ELSE sender END AND zone IS NOT NULL),
            recipient = CASE WHEN sender = me THEN recipient ELSE sender END
        WHERE id = (a->>'id')::uuid AND me IN (sender,recipient) AND state <> 'blocked'
            AND api.friend_allowed(sender,recipient,a->'audience');
        IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    ELSE
        RAISE insufficient_privilege;
    END IF;
    NEW.applied := true;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION api.friend_act() FROM PUBLIC;
CREATE TRIGGER friend_act BEFORE INSERT ON api.friend_actions FOR EACH ROW EXECUTE FUNCTION api.friend_act();
