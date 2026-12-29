-- The membership trigger copies the final legacy snapshot when a rider leaves.
-- That snapshot can be missing or older than a realtime timestamp checkpoint.
CREATE FUNCTION rides_schema.preserve_roll_call_observation() RETURNS trigger AS $$
BEGIN
    NEW.last_observed_at := GREATEST(NEW.last_observed_at, OLD.last_observed_at);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER retain_latest_observation BEFORE UPDATE OF membership_active
    ON rides_schema.roll_call_members FOR EACH ROW
    WHEN (OLD.membership_active AND NOT NEW.membership_active)
    EXECUTE FUNCTION rides_schema.preserve_roll_call_observation();
