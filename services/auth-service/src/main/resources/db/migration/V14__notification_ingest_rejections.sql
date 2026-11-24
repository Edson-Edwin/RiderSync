CREATE TABLE auth_schema.notification_ingest_rejections (
    source text NOT NULL,
    source_position text NOT NULL,
    reason text NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (source,source_position)
);

-- Shared-schema installations atomically move source records into the inbox.
-- During a rolling upgrade a source service may not have migrated yet.
CREATE FUNCTION auth_schema.import_operational_notices() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    source_name text;
    source_table regclass;
    item record;
    notice jsonb;
    imported integer := 0;
BEGIN
    FOREACH source_name IN ARRAY ARRAY['rides_schema.operational_outbox',
            'events_schema.operational_outbox','rental_schema.operational_outbox'] LOOP
        source_table := to_regclass(source_name);
        IF source_table IS NULL THEN CONTINUE; END IF;
        FOR item IN EXECUTE format(
                'SELECT id,payload::text AS payload FROM %s ORDER BY created_at,id LIMIT 20 FOR UPDATE SKIP LOCKED',source_table)
        LOOP
            BEGIN
                notice := item.payload::jsonb;
                IF jsonb_typeof(notice) IS DISTINCT FROM 'object'
                   OR (notice->>'notice_id')::uuid IS DISTINCT FROM item.id
                   OR notice->>'recipient_id' IS NULL OR notice->>'object_id' IS NULL
                   OR notice->>'occurred_at' IS NULL OR notice->>'kind' IS NULL
                   OR notice->>'object_type' IS NULL THEN
                    RAISE EXCEPTION 'Invalid operational record' USING ERRCODE='22023';
                END IF;
                PERFORM auth_schema.record_operational_notice(item.id,(notice->>'recipient_id')::uuid,
                    notice->>'kind',notice->>'object_type',(notice->>'object_id')::uuid,
                    (notice->>'occurred_at')::timestamptz,(notice->>'scheduled_at')::timestamptz);
            EXCEPTION WHEN data_exception OR check_violation THEN
                INSERT INTO auth_schema.notification_ingest_rejections(source,source_position,reason)
                VALUES(source_name,item.id::text,'invalid_record') ON CONFLICT DO NOTHING;
            END;
            EXECUTE format('DELETE FROM %s WHERE id=$1',source_table) USING item.id;
            imported := imported + 1;
        END LOOP;
    END LOOP;
    RETURN imported;
END $$;
