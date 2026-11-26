-- Keep delivery references and counts, never completed credential envelopes.
CREATE FUNCTION auth_schema.redact_delivery_payload() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.topic IN ('otp.requested','password.reset.requested') THEN
        -- A delayed failure from another relay must not restore an acknowledged envelope.
        IF TG_OP='UPDATE' AND OLD.published THEN NEW.published:=true; END IF;
        IF NEW.published THEN NEW.payload:='{}'; NEW.last_error:=NULL; END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER redact_delivery_payload BEFORE INSERT OR UPDATE ON auth_schema.outbox_events
    FOR EACH ROW EXECUTE FUNCTION auth_schema.redact_delivery_payload();
UPDATE auth_schema.outbox_events SET payload='{}',last_error=NULL
    WHERE published AND topic IN ('otp.requested','password.reset.requested');
CREATE INDEX outbox_pending_credentials ON auth_schema.outbox_events(topic,created_at)
    WHERE NOT published AND topic IN ('otp.requested','password.reset.requested');
