-- Browser-only social data. Hub finalization gives the login DML, so enforce
-- every transition in RLS and invoker triggers, including agent exclusion.
CREATE TABLE api.friend_invites (
    issuer text PRIMARY KEY DEFAULT auth.subject() REFERENCES api.profiles,
    id uuid UNIQUE NOT NULL,
    digest text UNIQUE NOT NULL CHECK (length(digest) = 64),
    alias text NOT NULL,
    made timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires timestamptz NOT NULL DEFAULT clock_timestamp() + interval '24 hours'
);
CREATE POLICY issuer ON api.friend_invites FOR SELECT TO ah_calorie_tracker
    USING (issuer = auth.subject() AND auth.token_digest() IS NULL);
CREATE POLICY issue ON api.friend_invites FOR INSERT TO ah_calorie_tracker
    WITH CHECK (issuer = auth.subject() AND auth.token_digest() IS NULL AND pg_trigger_depth() > 0);
CREATE POLICY cancel ON api.friend_invites FOR DELETE TO ah_calorie_tracker
    USING (issuer = auth.subject() AND auth.token_digest() IS NULL AND pg_trigger_depth() > 0);

-- One durable pair guard. A fresh random block ID is also its unblock version.
CREATE TABLE api.friend_guards (
    lo text REFERENCES api.profiles, hi text REFERENCES api.profiles,
    closed timestamptz NOT NULL DEFAULT '-infinity',
    block_lo uuid UNIQUE, block_hi uuid UNIQUE,
    name_lo text, name_hi text, phrase text,
    PRIMARY KEY (lo, hi), CHECK (lo < hi)
);
CREATE POLICY guard_read ON api.friend_guards FOR SELECT TO ah_calorie_tracker
    USING (auth.subject() IN (lo,hi) AND auth.token_digest() IS NULL);
CREATE POLICY guard_new ON api.friend_guards FOR INSERT TO ah_calorie_tracker
    WITH CHECK (auth.subject() IN (lo,hi) AND auth.token_digest() IS NULL AND pg_trigger_depth() > 0);
CREATE POLICY guard_change ON api.friend_guards FOR UPDATE TO ah_calorie_tracker
    USING (auth.subject() IN (lo,hi) AND auth.token_digest() IS NULL AND pg_trigger_depth() > 0)
    WITH CHECK (auth.subject() IN (lo,hi) AND auth.token_digest() IS NULL AND pg_trigger_depth() > 0);

CREATE TABLE api.friend_requests (
    digest text PRIMARY KEY REFERENCES api.friend_invites(digest) ON DELETE CASCADE,
    claimant text NOT NULL DEFAULT auth.subject() REFERENCES api.profiles,
    receipt uuid UNIQUE NOT NULL, alias text, phrase text,
    withdrawn boolean NOT NULL DEFAULT false
);
CREATE POLICY claim ON api.friend_requests FOR INSERT TO ah_calorie_tracker
    WITH CHECK (auth.subject() = claimant AND auth.token_digest() IS NULL AND pg_trigger_depth() > 0);
CREATE POLICY withdraw ON api.friend_requests FOR UPDATE TO ah_calorie_tracker
    USING (auth.subject() = claimant AND auth.token_digest() IS NULL AND pg_trigger_depth() > 0)
    WITH CHECK (auth.subject() = claimant AND auth.token_digest() IS NULL AND withdrawn AND pg_trigger_depth() > 0);
CREATE TABLE api.friend_links (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lo text NOT NULL, hi text NOT NULL,
    name_lo text NOT NULL, name_hi text NOT NULL, phrase text NOT NULL,
    version uuid NOT NULL DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(lo,hi), FOREIGN KEY(lo,hi) REFERENCES api.friend_guards
);
CREATE POLICY members ON api.friend_links FOR SELECT TO ah_calorie_tracker
    USING (auth.subject() IN (lo,hi) AND auth.token_digest() IS NULL);
CREATE POLICY accept ON api.friend_links FOR INSERT TO ah_calorie_tracker
    WITH CHECK (auth.subject() IN (lo,hi) AND auth.token_digest() IS NULL AND pg_trigger_depth() > 0);
-- The viewer needs UPDATE visibility for FOR SHARE. Only a trigger can advance a version.
CREATE POLICY lock_link ON api.friend_links FOR UPDATE TO ah_calorie_tracker
    USING (auth.subject() IN (lo,hi) AND auth.token_digest() IS NULL)
    WITH CHECK (auth.subject() IN (lo,hi) AND auth.token_digest() IS NULL AND pg_trigger_depth() > 0);
CREATE POLICY leave_pair ON api.friend_links FOR DELETE TO ah_calorie_tracker
    USING (auth.subject() IN (lo,hi) AND auth.token_digest() IS NULL);

-- Only the issuer sees a live request. A blind claim cannot look up its issuer.
CREATE POLICY incoming ON api.friend_requests FOR SELECT TO ah_calorie_tracker
    USING (auth.token_digest() IS NULL AND (
        (claimant = auth.subject() AND pg_trigger_depth() > 0) OR
        (NOT withdrawn AND claimant <> auth.subject() AND EXISTS (
            SELECT FROM api.friend_invites i WHERE i.digest = friend_requests.digest
            AND i.expires > clock_timestamp() AND NOT EXISTS (
                SELECT FROM api.friend_links l WHERE (l.lo,l.hi) = (least(i.issuer,claimant),greatest(i.issuer,claimant))
            ) AND NOT EXISTS (
                SELECT FROM api.friend_guards g
                WHERE (g.lo,g.hi) = (least(i.issuer,claimant),greatest(i.issuer,claimant))
                AND (g.block_lo IS NOT NULL OR g.block_hi IS NOT NULL OR g.closed >= i.made)
            )
        ))
    ));

-- Unique slots enforce the limit at both ends without exposing either graph.
CREATE TABLE api.friend_slots (
    member text REFERENCES api.profiles, slot integer CHECK(slot BETWEEN 1 AND 20),
    link uuid NOT NULL REFERENCES api.friend_links ON DELETE CASCADE,
    PRIMARY KEY(member,slot), UNIQUE(member,link)
);
CREATE POLICY take_slot ON api.friend_slots FOR INSERT TO ah_calorie_tracker
    WITH CHECK (auth.token_digest() IS NULL AND pg_trigger_depth() > 0 AND EXISTS (
        SELECT FROM api.friend_links l WHERE l.id = link AND member IN (l.lo,l.hi)
    ));

CREATE TABLE api.friend_shares (
    link uuid REFERENCES api.friend_links ON DELETE CASCADE,
    giver text DEFAULT auth.subject() REFERENCES api.profiles, PRIMARY KEY(link,giver)
);
CREATE POLICY share_read ON api.friend_shares FOR SELECT TO ah_calorie_tracker
    USING (auth.token_digest() IS NULL AND EXISTS (SELECT FROM api.friend_links l WHERE l.id = link));
CREATE POLICY lock_share ON api.friend_shares FOR UPDATE TO ah_calorie_tracker
    USING (auth.token_digest() IS NULL AND EXISTS (SELECT FROM api.friend_links l WHERE l.id = link))
    WITH CHECK (auth.is_server());
CREATE POLICY publish ON api.friend_shares FOR INSERT TO ah_calorie_tracker
    WITH CHECK (auth.token_digest() IS NULL AND giver = auth.subject() AND pg_trigger_depth() > 0
        AND EXISTS (SELECT FROM api.friend_links l WHERE l.id = link));
CREATE POLICY stop_share ON api.friend_shares FOR DELETE TO ah_calorie_tracker
    USING (auth.token_digest() IS NULL AND giver = auth.subject());

CREATE FUNCTION api.friend_closed() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    UPDATE api.friend_guards SET closed = clock_timestamp() WHERE (lo,hi) = (OLD.lo,OLD.hi);
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    RETURN OLD;
END $$;
CREATE TRIGGER close_link BEFORE DELETE ON api.friend_links FOR EACH ROW EXECUTE FUNCTION api.friend_closed();

-- Only short-lived operation IDs and rate windows survive execution. Never
-- persist the input document, raw code, preview or signed login material.
CREATE TABLE api.friend_actions (
    actor text DEFAULT auth.subject() REFERENCES api.profiles, op uuid,
    kind text NOT NULL, args jsonb, made timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(actor,op)
);
CREATE POLICY own_action ON api.friend_actions TO ah_calorie_tracker
    USING (actor = auth.subject() AND auth.token_digest() IS NULL AND pg_trigger_depth() > 0)
    WITH CHECK (actor = auth.subject() AND auth.token_digest() IS NULL AND args IS NULL);

-- A maintenance pause is a separate, additive owner migration replacing this
-- constant. Keep reads and new grants disabled until projections are rebuilt.
CREATE FUNCTION api.friend_maintenance() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS 'SELECT true';

-- Publication is independent of the social graph on meal writes. The only
-- cross-owner policy path is day -> calendar -> grant -> live pair.
CREATE TABLE api.friend_calendars (
    publisher text PRIMARY KEY REFERENCES api.profiles, zone text NOT NULL
);
CREATE TABLE api.friend_days (
    publisher text REFERENCES api.friend_calendars ON DELETE CASCADE,
    local_day date, kcal numeric NOT NULL, PRIMARY KEY(publisher,local_day)
);
CREATE POLICY maintain ON api.friend_calendars TO ah_calorie_tracker
    USING (publisher = auth.subject() AND pg_trigger_depth() > 0)
    WITH CHECK (publisher = auth.subject() AND pg_trigger_depth() > 0);
CREATE POLICY maintain ON api.friend_days TO ah_calorie_tracker
    USING (publisher = auth.subject() AND pg_trigger_depth() > 0)
    WITH CHECK (publisher = auth.subject() AND pg_trigger_depth() > 0);
CREATE POLICY live_calendar ON api.friend_calendars FOR SELECT TO ah_calorie_tracker
    USING (auth.subject() IS NOT NULL AND auth.token_digest() IS NULL AND api.friend_maintenance() AND
        (publisher = auth.subject() OR EXISTS (
            SELECT FROM api.friend_shares s JOIN api.friend_links l ON l.id = s.link
            JOIN api.friend_guards g USING (lo,hi)
            WHERE s.giver = publisher AND auth.subject() IN (l.lo,l.hi)
              AND g.block_lo IS NULL AND g.block_hi IS NULL
        )));
CREATE POLICY live_day ON api.friend_days FOR SELECT TO ah_calorie_tracker
    USING (auth.subject() IS NOT NULL AND auth.token_digest() IS NULL AND EXISTS (
        SELECT FROM api.friend_calendars c WHERE c.publisher = friend_days.publisher
        AND friend_days.local_day BETWEEN (statement_timestamp() AT TIME ZONE c.zone)::date - 6
                                     AND (statement_timestamp() AT TIME ZONE c.zone)::date
    ));

-- Hub locks the owner's profile before creating or editing a meal. Its
-- delete path only reads the profile. Take the same lock before DELETE
-- visits any meal, even if the first grant is still being created.
CREATE FUNCTION api.friend_lock_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
    me text := auth.subject();
BEGIN
    IF me IS NOT NULL AND api.friend_maintenance() THEN
        PERFORM 1 FROM api.profiles WHERE user_id = me FOR UPDATE;
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION api.friend_lock_delete() FROM PUBLIC;
CREATE TRIGGER lock_delete_profile BEFORE DELETE ON api.meals
    FOR EACH STATEMENT EXECUTE FUNCTION api.friend_lock_delete();

CREATE FUNCTION api.friend_project() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
    me text := auth.subject();
    z text;
    first_day date;
    affected date[];
    d date;
    full_refresh boolean := TG_TABLE_NAME <> 'meals';
BEGIN
    IF TG_TABLE_NAME = 'friend_shares' THEN
        IF TG_OP = 'DELETE' THEN
            -- A parent deletion cascades both grants. The peer's private
            -- projection is inaccessible immediately and swept on next visit.
            IF OLD.giver = me THEN
                UPDATE api.friend_links SET version = gen_random_uuid() WHERE id = OLD.link;
                IF NOT EXISTS (SELECT FROM api.friend_shares WHERE giver = me) THEN
                    DELETE FROM api.friend_calendars WHERE publisher = me;
                END IF;
            END IF;
            RETURN NULL;
        END IF;
        UPDATE api.friend_links SET version = gen_random_uuid() WHERE id = NEW.link;
    END IF;
    IF NOT api.friend_maintenance() THEN
        -- A skipped journal or zone change invalidates the entire publication.
        -- Cascading the days prevents a later resume from serving stale sums.
        DELETE FROM api.friend_calendars WHERE publisher = me;
        RETURN NULL;
    END IF;
    -- Journal writes already hold this lock, including deletes.
    SELECT timezone INTO STRICT z FROM api.profiles WHERE user_id = me FOR UPDATE;
    first_day := (statement_timestamp() AT TIME ZONE z)::date - 6;
    IF TG_TABLE_NAME = 'friend_shares' THEN
        INSERT INTO api.friend_calendars VALUES(me,z)
        ON CONFLICT(publisher) DO UPDATE SET zone = EXCLUDED.zone;
    ELSIF TG_TABLE_NAME = 'profiles' THEN
        UPDATE api.friend_calendars SET zone = z WHERE publisher = me;
        IF NOT FOUND THEN RETURN NULL; END IF;
    ELSE
        IF NOT EXISTS (SELECT FROM api.friend_calendars WHERE publisher = me) THEN RETURN NULL; END IF;
        IF TG_OP <> 'INSERT' THEN affected := array_append(affected,(OLD.occurred_at AT TIME ZONE z)::date); END IF;
        IF TG_OP <> 'DELETE' THEN affected := array_append(affected,(NEW.occurred_at AT TIME ZONE z)::date); END IF;
    END IF;
    DELETE FROM api.friend_days WHERE publisher = me
      AND (full_refresh OR local_day < first_day OR local_day = ANY(affected));
    IF full_refresh THEN
        INSERT INTO api.friend_days
        SELECT me, (occurred_at AT TIME ZONE z)::date, sum(total_kcal)
        FROM api.meals WHERE user_id = me AND daily_goal_kcal IS NULL AND label <> '__tracker_daily_goal_v1__'
          AND (occurred_at AT TIME ZONE z)::date >= first_day GROUP BY 2;
    ELSE
        FOR d IN SELECT DISTINCT unnest(affected) LOOP
            IF d < first_day THEN CONTINUE; END IF;
            INSERT INTO api.friend_days
            SELECT me, d, sum(total_kcal) FROM api.meals
            WHERE user_id = me AND daily_goal_kcal IS NULL AND label <> '__tracker_daily_goal_v1__'
              AND occurred_at >= ((d - 1)::timestamp AT TIME ZONE 'UTC')
              AND occurred_at < ((d + 2)::timestamp AT TIME ZONE 'UTC')
              AND (occurred_at AT TIME ZONE z)::date = d
            HAVING count(*) > 0;
        END LOOP;
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER publish_share AFTER INSERT OR DELETE ON api.friend_shares
    FOR EACH ROW EXECUTE FUNCTION api.friend_project();
CREATE TRIGGER publish_meal AFTER INSERT OR UPDATE OR DELETE ON api.meals
    FOR EACH ROW EXECUTE FUNCTION api.friend_project();
CREATE TRIGGER publish_zone AFTER UPDATE OF timezone ON api.profiles
    FOR EACH ROW WHEN (OLD.timezone IS DISTINCT FROM NEW.timezone) EXECUTE FUNCTION api.friend_project();

CREATE FUNCTION api.friend_preview() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
    WITH calendar AS (
        SELECT timezone AS zone, (statement_timestamp() AT TIME ZONE timezone)::date AS today
        FROM api.profiles WHERE user_id = auth.subject() AND auth.token_digest() IS NULL
    ), totals AS (
        SELECT (occurred_at AT TIME ZONE zone)::date AS d, round(sum(total_kcal)) AS kcal
        FROM api.meals CROSS JOIN calendar WHERE user_id = auth.subject()
          AND daily_goal_kcal IS NULL AND label <> '__tracker_daily_goal_v1__'
          AND occurred_at >= ((today - 7)::timestamp AT TIME ZONE 'UTC')
          AND occurred_at < ((today + 2)::timestamp AT TIME ZONE 'UTC') GROUP BY 1
    )
    SELECT jsonb_agg(jsonb_build_object('date',today-i,'kcal',kcal) ORDER BY i DESC)
    FROM calendar CROSS JOIN generate_series(0,6) i LEFT JOIN totals ON d = today-i
$$;

-- The browser adapter supplies a server-only audience per transaction.
-- Pair checks run on the locked row, including pending decisions and blocks.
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

CREATE FUNCTION api.friend_act() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
    me text := auth.subject();
    a jsonb := NEW.args;
    target uuid := (a->>'id')::uuid;
    inv api.friend_invites;
    req api.friend_requests;
    pair api.friend_links;
    left_id text;
    right_id text;
    peer text;
    participant text;
    n integer;
    z text;
BEGIN
    IF me IS NULL OR auth.token_digest() IS NOT NULL OR NEW.actor IS DISTINCT FROM me
        OR NOT api.friend_allowed(me,me,a->'audience') THEN
        RAISE insufficient_privilege;
    END IF;
    -- Serialize sparse graph mutations, including opposite first requests.
    -- Only friendships use this lock. Journal readers and saves never take it.
    PERFORM pg_advisory_xact_lock(693003);
    NEW.args := NULL;
    NEW.made := clock_timestamp();
    DELETE FROM api.friend_actions WHERE actor = me AND made <= NEW.made - interval '24 hours';
    IF EXISTS (SELECT FROM api.friend_actions WHERE actor = me AND op = NEW.op) THEN
        RAISE unique_violation;
    END IF;
    IF NEW.kind IN ('invite','request') THEN
        SELECT count(*) INTO n FROM api.friend_actions WHERE actor = me AND kind = NEW.kind;
        IF n >= (CASE WHEN NEW.kind = 'invite' THEN 5 ELSE 10 END) THEN
            RAISE EXCEPTION 'Limited' USING ERRCODE = '25006';
        END IF;
    END IF;
    DELETE FROM api.friend_invites WHERE issuer = me AND expires <= NEW.made;
    IF NEW.kind = 'invite' THEN
        SELECT * INTO inv FROM api.friend_invites WHERE issuer = me;
        IF inv.id IS DISTINCT FROM (a->>'replace')::uuid THEN RAISE unique_violation; END IF;
        DELETE FROM api.friend_invites WHERE issuer = me;
        INSERT INTO api.friend_invites(id,digest,alias,expires)
        VALUES(target,a->>'digest',a->>'name',least((a->>'expires_at')::timestamptz,NEW.made + interval '24 hours'));
    ELSIF NEW.kind = 'cancel' THEN
        DELETE FROM api.friend_invites WHERE id = target AND issuer = me;
        IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    ELSIF NEW.kind = 'request' THEN
        IF NOT EXISTS (SELECT FROM api.friend_invites WHERE digest = a->>'digest' AND issuer = me) THEN
            BEGIN
                INSERT INTO api.friend_requests(digest,receipt,alias,phrase)
                VALUES(a->>'digest',target,a->>'name',a->>'phrase');
            EXCEPTION WHEN foreign_key_violation OR unique_violation THEN
                -- Commit the attempt charge and return the same receipt either way.
                NULL;
            END;
        END IF;
    ELSIF NEW.kind = 'withdraw' THEN
        UPDATE api.friend_requests SET withdrawn = true, alias = NULL, phrase = NULL
        WHERE receipt = target AND claimant = me;
    ELSIF NEW.kind = 'unblock' THEN
        UPDATE api.friend_guards SET
            block_lo = CASE WHEN lo <> me THEN block_lo END,
            block_hi = CASE WHEN hi <> me THEN block_hi END,
            name_lo = CASE WHEN lo <> me THEN name_lo END,
            name_hi = CASE WHEN hi <> me THEN name_hi END,
            phrase = CASE WHEN (lo = me AND block_hi IS NOT NULL) OR (hi = me AND block_lo IS NOT NULL) THEN phrase END,
            closed = clock_timestamp()
        WHERE ((lo = me AND block_lo = target) OR (hi = me AND block_hi = target))
            AND api.friend_allowed(lo,hi,a->'audience');
        IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    ELSIF NEW.kind IN ('start','block') THEN
        SELECT * INTO pair FROM api.friend_links WHERE id = target
            AND api.friend_allowed(lo,hi,a->'audience') FOR UPDATE;
        IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
        IF pair.version IS DISTINCT FROM (a->>'version')::uuid THEN RAISE unique_violation; END IF;
        IF NEW.kind = 'start' THEN
            SELECT timezone INTO STRICT z FROM api.profiles WHERE user_id = me FOR UPDATE;
            IF NOT api.friend_maintenance() OR z IS DISTINCT FROM a->>'zone'
               OR api.friend_preview() IS DISTINCT FROM a->'days'
               OR (clock_timestamp() AT TIME ZONE z)::date <> (statement_timestamp() AT TIME ZONE z)::date THEN
                RAISE unique_violation;
            END IF;
            INSERT INTO api.friend_shares(link) VALUES(target);
        ELSE
            DELETE FROM api.friend_links WHERE id = target;
        END IF;
    ELSIF NEW.kind IN ('accept','decline','reject_block') THEN
        SELECT * INTO inv FROM api.friend_invites WHERE issuer = me;
        SELECT * INTO req FROM api.friend_requests WHERE digest = inv.digest AND receipt = target
            AND NOT withdrawn AND claimant <> me AND api.friend_allowed(me,claimant,a->'audience');
        IF NOT FOUND OR inv.expires <= clock_timestamp() THEN RAISE insufficient_privilege; END IF;
        peer := req.claimant;
        left_id := least(me,peer);
        right_id := greatest(me,peer);
        DELETE FROM api.friend_invites WHERE id = inv.id;
        IF NEW.kind = 'decline' THEN RETURN NEW; END IF;
        INSERT INTO api.friend_guards(lo,hi) VALUES(left_id,right_id) ON CONFLICT DO NOTHING;
        IF EXISTS (SELECT FROM api.friend_guards WHERE (lo,hi) = (left_id,right_id)
                AND (block_lo IS NOT NULL OR block_hi IS NOT NULL OR closed >= inv.made)) THEN
            RAISE insufficient_privilege;
        END IF;
        pair.lo := left_id;
        pair.hi := right_id;
        pair.name_lo := CASE WHEN left_id = me THEN inv.alias ELSE req.alias END;
        pair.name_hi := CASE WHEN right_id = me THEN inv.alias ELSE req.alias END;
        pair.phrase := req.phrase;
        IF NEW.kind = 'accept' THEN
            INSERT INTO api.friend_links(lo,hi,name_lo,name_hi,phrase)
            VALUES(left_id,right_id,pair.name_lo,pair.name_hi,req.phrase) RETURNING id INTO pair.id;
            FOREACH participant IN ARRAY ARRAY[left_id,right_id] LOOP
                FOR n IN 1..20 LOOP
                    INSERT INTO api.friend_slots VALUES(participant,n,pair.id) ON CONFLICT DO NOTHING;
                    EXIT WHEN FOUND;
                    IF n = 20 THEN RAISE EXCEPTION 'Limited' USING ERRCODE = '25006'; END IF;
                END LOOP;
            END LOOP;
            UPDATE api.friend_guards SET closed = clock_timestamp() WHERE (lo,hi) = (left_id,right_id);
        ELSE
            DELETE FROM api.friend_links WHERE (lo,hi) = (left_id,right_id);
        END IF;
    ELSE
        RAISE insufficient_privilege;
    END IF;
    IF NEW.kind IN ('block','reject_block') THEN
        UPDATE api.friend_guards SET closed = clock_timestamp(),
            block_lo = CASE WHEN lo = me THEN gen_random_uuid() ELSE block_lo END,
            block_hi = CASE WHEN hi = me THEN gen_random_uuid() ELSE block_hi END,
            name_lo = CASE WHEN lo = me THEN pair.name_hi ELSE name_lo END,
            name_hi = CASE WHEN hi = me THEN pair.name_lo ELSE name_hi END,
            phrase = pair.phrase
        WHERE (lo,hi) = (pair.lo,pair.hi);
        IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER friend_act BEFORE INSERT ON api.friend_actions FOR EACH ROW EXECUTE FUNCTION api.friend_act();
REVOKE ALL ON FUNCTION api.friend_act(), api.friend_closed(), api.friend_project(),
    api.friend_preview(), api.friend_maintenance() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.friend_preview(), api.friend_maintenance() TO ah_calorie_tracker;

-- Best-effort owner sweep on list refresh. Revocation never depends on it.
CREATE POLICY sweep_calendar ON api.friend_calendars FOR DELETE TO ah_calorie_tracker
    USING (publisher = auth.subject() AND auth.token_digest() IS NULL AND NOT EXISTS (
        SELECT FROM api.friend_shares WHERE giver = auth.subject()
    ));
CREATE POLICY sweep_invite ON api.friend_invites FOR DELETE TO ah_calorie_tracker
    USING (issuer = auth.subject() AND auth.token_digest() IS NULL AND expires <= clock_timestamp());
-- These sweeps need no caller-selected columns. The DELETE policies provide
-- the complete filter even for rows outside the SELECT visibility window.
CREATE POLICY sweep_days ON api.friend_days FOR DELETE TO ah_calorie_tracker
    USING (publisher = auth.subject() AND auth.token_digest() IS NULL AND EXISTS (
        SELECT FROM api.friend_calendars c WHERE c.publisher = friend_days.publisher
          AND friend_days.local_day < (statement_timestamp() AT TIME ZONE c.zone)::date - 6
    ));
CREATE POLICY sweep_actions ON api.friend_actions FOR DELETE TO ah_calorie_tracker
    USING (actor = auth.subject() AND auth.token_digest() IS NULL AND made <= now() - interval '24 hours');
