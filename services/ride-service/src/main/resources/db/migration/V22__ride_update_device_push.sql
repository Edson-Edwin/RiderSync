CREATE TABLE rides_schema.ride_push_devices (
    installation_id uuid PRIMARY KEY,
    user_id uuid NOT NULL,
    token varchar(4096) NOT NULL UNIQUE,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ride_push_devices_by_owner ON rides_schema.ride_push_devices(user_id);

CREATE TABLE rides_schema.ride_push_deliveries (
    event_id uuid NOT NULL REFERENCES rides_schema.ride_update_push_queue(id) ON DELETE CASCADE,
    installation_id uuid NOT NULL REFERENCES rides_schema.ride_push_devices(installation_id) ON DELETE CASCADE,
    due_at timestamptz NOT NULL DEFAULT now(),
    lease_id uuid,
    attempts integer NOT NULL DEFAULT 0,
    PRIMARY KEY (event_id, installation_id)
);
CREATE INDEX ride_push_due ON rides_schema.ride_push_deliveries(due_at);

-- Capture consent at the time of the change. Enrolling a device later must
-- never deliver a backlog of earlier private ride notifications.
CREATE FUNCTION rides_schema.queue_enrolled_ride_devices() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO rides_schema.ride_push_deliveries(event_id, installation_id)
        SELECT NEW.id, installation_id FROM rides_schema.ride_push_devices WHERE user_id=NEW.user_id;
    RETURN NEW;
END $$;
CREATE TRIGGER queue_enrolled_ride_devices AFTER INSERT ON rides_schema.ride_update_push_queue
    FOR EACH ROW EXECUTE FUNCTION rides_schema.queue_enrolled_ride_devices();

DO $$ BEGIN
    IF to_regclass('auth_schema.users') IS NOT NULL THEN
        ALTER TABLE rides_schema.ride_push_devices ADD FOREIGN KEY(user_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;
    END IF;
END $$;
