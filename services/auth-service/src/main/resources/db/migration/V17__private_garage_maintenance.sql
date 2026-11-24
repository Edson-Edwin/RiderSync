ALTER TABLE auth_schema.notice_kinds DROP CONSTRAINT notice_kinds_object_type_check;
ALTER TABLE auth_schema.notice_kinds ADD CHECK(object_type IN ('ride','event','booking','motorcycle'));
INSERT INTO auth_schema.notice_kinds(kind,object_type,title) VALUES
    ('GARAGE_SERVICE_DUE','motorcycle','Your motorcycle service reminder is due'),
    ('GARAGE_DOCUMENT_DUE','motorcycle','Your motorcycle document reminder is due');

CREATE TABLE auth_schema.garage_history(
    bike_id uuid NOT NULL REFERENCES auth_schema.motorcycles ON DELETE CASCADE,
    id uuid NOT NULL,
    kind text NOT NULL CHECK(kind IN ('ODOMETER','SERVICE')),
    recorded_on date NOT NULL,
    odometer_km integer CHECK(odometer_km BETWEEN 0 AND 9999999),
    note text CHECK(length(note) BETWEEN 1 AND 500),
    entered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(bike_id,id),
    CHECK((kind='ODOMETER' AND odometer_km IS NOT NULL) OR (kind='SERVICE' AND note IS NOT NULL))
);
-- Only the scoped retry key survives an owner correction. The corresponding
-- reading, note and date are deleted so a late PUT cannot bring them back.
CREATE TABLE auth_schema.garage_erased_entries(
    bike_id uuid NOT NULL REFERENCES auth_schema.motorcycles ON DELETE CASCADE,
    id uuid NOT NULL,
    PRIMARY KEY(bike_id,id)
);
CREATE INDEX garage_history_pages ON auth_schema.garage_history(bike_id,recorded_on DESC,entered_at DESC,id DESC);
CREATE INDEX garage_odometer_history ON auth_schema.garage_history(bike_id,recorded_on DESC,odometer_km DESC)
    WHERE odometer_km IS NOT NULL;
CREATE TABLE auth_schema.garage_reminders(
    bike_id uuid NOT NULL REFERENCES auth_schema.motorcycles ON DELETE CASCADE,
    id uuid NOT NULL,
    kind text NOT NULL CHECK(kind IN ('SERVICE','DOCUMENT_EXPIRY')),
    label text NOT NULL CHECK(length(label) BETWEEN 1 AND 100),
    due_on date,
    due_km integer CHECK(due_km BETWEEN 0 AND 9999999),
    status text NOT NULL DEFAULT 'SCHEDULED' CHECK(status IN ('SCHEDULED','DUE','DISMISSED')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(bike_id,id),
    CHECK(due_on IS NOT NULL OR due_km IS NOT NULL),
    CHECK(kind<>'DOCUMENT_EXPIRY' OR (due_on IS NOT NULL AND due_km IS NULL))
);
CREATE INDEX garage_pending_dates ON auth_schema.garage_reminders(due_on,bike_id)
    WHERE status='SCHEDULED' AND due_on IS NOT NULL;
CREATE INDEX garage_reminder_pages ON auth_schema.garage_reminders(bike_id,created_at DESC,id DESC);

-- A date is evaluated in the owner's selected timezone. Distance is evaluated
-- when a reading or reminder is saved, never inferred from a ride or rental.
CREATE FUNCTION auth_schema.deliver_garage_reminders(target_bike uuid) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE item record; dispatched integer:=0;
BEGIN
    FOR item IN
        SELECT r.bike_id,r.id,r.kind,b.user_id FROM auth_schema.garage_reminders r
        JOIN auth_schema.motorcycles b ON b.id=r.bike_id
        JOIN auth_schema.users u ON u.id=b.user_id AND u.is_active
        LEFT JOIN auth_schema.notice_preferences p ON p.user_id=b.user_id
        WHERE r.status='SCHEDULED' AND (target_bike IS NULL OR r.bike_id=target_bike)
        AND (
            (r.due_on<=(now() AT TIME ZONE 'UTC')::date+1
                AND r.due_on<=(now() AT TIME ZONE coalesce(p.time_zone,'Asia/Kolkata'))::date)
            OR (target_bike IS NOT NULL AND r.due_km<=(
                SELECT h.odometer_km FROM auth_schema.garage_history h
                WHERE h.bike_id=r.bike_id AND h.odometer_km IS NOT NULL
                ORDER BY h.recorded_on DESC,h.odometer_km DESC LIMIT 1))
        )
        ORDER BY r.due_on,r.bike_id,r.id LIMIT (CASE WHEN target_bike IS NULL THEN 64 END)
        FOR KEY SHARE OF u SKIP LOCKED FOR UPDATE OF b,r SKIP LOCKED
    LOOP
        UPDATE auth_schema.garage_reminders SET status='DUE'
            WHERE bike_id=item.bike_id AND id=item.id AND status='SCHEDULED';
        IF FOUND THEN
            INSERT INTO auth_schema.notice_preferences(user_id) VALUES(item.user_id) ON CONFLICT DO NOTHING;
            -- Only generic text and a private deep link enter the inbox. Neither
            -- the maintenance note nor the expiry type enters any provider queue.
            INSERT INTO auth_schema.operational_notices(source_id,recipient_id,kind,object_type,object_id,created_at,email_status)
            VALUES(gen_random_uuid(),item.user_id,CASE WHEN item.kind='SERVICE' THEN 'GARAGE_SERVICE_DUE' ELSE 'GARAGE_DOCUMENT_DUE' END,
                'motorcycle',item.bike_id,clock_timestamp(),'IN_APP_ONLY');
            dispatched:=dispatched+1;
        END IF;
    END LOOP;
    RETURN dispatched;
END $$;

CREATE INDEX garage_inbox_by_bike ON auth_schema.operational_notices(object_id,recipient_id) WHERE object_type='motorcycle';
CREATE FUNCTION auth_schema.erase_garage_notices() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM auth_schema.operational_notices
        WHERE object_type='motorcycle' AND object_id=OLD.id AND recipient_id=OLD.user_id;
    RETURN OLD;
END $$;
CREATE TRIGGER garage_notice_erasure AFTER DELETE ON auth_schema.motorcycles
    FOR EACH ROW EXECUTE FUNCTION auth_schema.erase_garage_notices();
