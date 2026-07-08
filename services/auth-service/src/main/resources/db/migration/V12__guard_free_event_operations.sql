-- The event service can migrate its schema before this service starts.
SELECT auth_schema.install_account_guard(to_regclass('events_schema.event_staff'), ARRAY['user_id']);
DO $$ BEGIN
    IF to_regclass('events_schema.event_admission_attempt') IS NOT NULL THEN
        PERFORM auth_schema.install_account_guard('events_schema.event_attendees'::regclass, ARRAY['user_id','admitted_by']);
    END IF;
END $$;
