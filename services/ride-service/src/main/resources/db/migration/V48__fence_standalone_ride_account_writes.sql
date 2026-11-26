-- A split database has no local accounts. A shared deployment may acquire auth_schema
-- after V10/V11 ran. Fence new writes in that case exactly as an installed FK would.
CREATE FUNCTION rides_schema.require_current_core_account() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE account uuid; locked uuid;
BEGIN
    IF to_regclass('auth_schema.users') IS NULL THEN RETURN NEW; END IF;
    account:=(to_jsonb(NEW)->>TG_ARGV[0])::uuid;
    IF account IS NULL OR (TG_OP='UPDATE' AND (to_jsonb(OLD)->>TG_ARGV[0])::uuid IS NOT DISTINCT FROM account)
       THEN RETURN NEW; END IF;
    SELECT id INTO locked FROM auth_schema.users WHERE id=account FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='23503'; END IF;
    RETURN NEW;
END $$;
DO $$
DECLARE item record;
BEGIN
    FOR item IN SELECT * FROM (VALUES ('rides','creator_id','creator_account'),
        ('ride_participants','user_id','participant_account'),('ride_location_snapshots','user_id','snapshot_account'),
        ('rider_statuses','user_id','rider_status_account')) AS targets(table_name,column_name,constraint_name) LOOP
        IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid=to_regclass('rides_schema.'||item.table_name)
                      AND conname=item.constraint_name AND contype='f') THEN
            EXECUTE format('CREATE TRIGGER fence_core_account BEFORE INSERT OR UPDATE OF %I ON rides_schema.%I
                         FOR EACH ROW EXECUTE FUNCTION rides_schema.require_current_core_account(%L)',
                         item.column_name,item.table_name,item.column_name);
        END IF;
    END LOOP;
END $$;
