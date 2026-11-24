CREATE TABLE event_staff (
    event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    role text NOT NULL CHECK (role IN ('COHOST','CHECK_IN')),
    accepted boolean NOT NULL DEFAULT false,
    PRIMARY KEY (event_id,user_id)
);
CREATE INDEX event_staff_by_user ON event_staff(user_id,event_id);
DO $$ BEGIN
    IF to_regprocedure('auth_schema.install_account_guard(regclass,text[])') IS NOT NULL THEN
        PERFORM auth_schema.install_account_guard('event_staff'::regclass,ARRAY['user_id']);
    END IF;
END $$;
