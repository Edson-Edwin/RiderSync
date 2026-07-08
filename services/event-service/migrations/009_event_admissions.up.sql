ALTER TABLE event_attendees
    ADD COLUMN gate_code UUID,
    ADD COLUMN admitted_at TIMESTAMPTZ,
    ADD COLUMN admitted_by UUID,
    ADD COLUMN admission_attempt UUID,
    ADD CONSTRAINT event_admission_has_attempt CHECK ((admitted_at IS NULL) = (admission_attempt IS NULL));

CREATE UNIQUE INDEX event_pass_code ON event_attendees (event_id, gate_code) WHERE gate_code IS NOT NULL;
CREATE UNIQUE INDEX event_admission_attempt ON event_attendees (event_id, admission_attempt) WHERE admission_attempt IS NOT NULL;

CREATE FUNCTION protect_event_admission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status IS DISTINCT FROM NEW.status THEN
        IF OLD.admitted_at IS NOT NULL THEN
            RAISE EXCEPTION 'A checked-in RSVP cannot change status' USING ERRCODE = '23514', CONSTRAINT = 'event_admitted_status_immutable';
        END IF;
        NEW.gate_code := NULL;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER protect_event_admission BEFORE UPDATE OF status ON event_attendees
    FOR EACH ROW EXECUTE FUNCTION protect_event_admission();

DO $$ BEGIN
    IF to_regprocedure('auth_schema.install_account_guard(regclass,text[])') IS NOT NULL THEN
        PERFORM auth_schema.install_account_guard('event_attendees'::regclass,ARRAY['user_id','admitted_by']);
    END IF;
END $$;
