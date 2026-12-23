-- The fixed journal gateway supports typed settings through the same
-- owner-scoped, quota-checked writes and revision checks as other entries.
-- Reserve one zero-energy record outside the reporting period. The adapter
-- removes this record from meal lists, counts and daily totals.
ALTER TABLE api.meals ADD COLUMN daily_goal_kcal integer
    CHECK (daily_goal_kcal > 0);
CREATE UNIQUE INDEX one_daily_goal_per_user ON api.meals (user_id)
    WHERE daily_goal_kcal IS NOT NULL;

CREATE FUNCTION api.check_daily_goal() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.daily_goal_kcal IS NOT NULL AND auth.token_digest() IS NOT NULL THEN
            RAISE EXCEPTION 'Only the owner can clear a daily goal' USING ERRCODE = '42501';
        END IF;
        RETURN OLD;
    END IF;
    IF NEW.label = '__tracker_daily_goal_v1__' THEN
        IF auth.token_digest() IS NOT NULL OR NEW.user_id IS DISTINCT FROM auth.subject()
           OR (TG_OP = 'UPDATE' AND OLD.daily_goal_kcal IS NULL) THEN
            RAISE EXCEPTION 'Only the owner can set a daily goal' USING ERRCODE = '42501';
        END IF;
        IF NEW.occurred_at <> timestamptz '2199-01-02 00:00:00+00'
           OR NEW.items <> '[{"food":"Daily goal","portion":"setting","kcal":0}]'::jsonb
           OR NEW.total_kcal <> 0 OR NEW.notes !~ '^[1-9][0-9]{0,8}$' THEN
            RAISE EXCEPTION 'Invalid daily goal' USING ERRCODE = '23514';
        END IF;
        NEW.daily_goal_kcal := NEW.notes::integer;
    ELSIF NEW.daily_goal_kcal IS NOT NULL OR (TG_OP = 'UPDATE' AND OLD.daily_goal_kcal IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot change journal record type' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION api.check_daily_goal() FROM PUBLIC;
CREATE TRIGGER check_daily_goal BEFORE INSERT OR UPDATE OR DELETE ON api.meals
    FOR EACH ROW EXECUTE FUNCTION api.check_daily_goal();
