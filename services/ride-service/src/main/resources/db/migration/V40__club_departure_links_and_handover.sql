CREATE TABLE rides_schema.club_ride_links (
    club_id uuid NOT NULL REFERENCES rides_schema.clubs ON DELETE CASCADE,
    ride_id uuid NOT NULL REFERENCES rides_schema.rides ON DELETE CASCADE,
    PRIMARY KEY (club_id, ride_id)
);
CREATE VIEW rides_schema.club_departure_rides AS
    SELECT club_id, ride_id FROM rides_schema.club_ride_links
    UNION SELECT club_id, confirmed_ride_id FROM rides_schema.club_ride_polls WHERE confirmed_ride_id IS NOT NULL;

CREATE TABLE rides_schema.departure_follow_ups (
    ride_id uuid NOT NULL REFERENCES rides_schema.rides ON DELETE CASCADE,
    id uuid NOT NULL,
    rider_id uuid NOT NULL,
    assignee_id uuid,
    note varchar(400) NOT NULL CHECK (length(trim(note)) > 0),
    resolved boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (ride_id,id)
);

-- Keep the work visible to the remaining leadership when its assignee leaves
-- or loses their accepted role. Dropping the subject removes their private note.
CREATE FUNCTION rides_schema.update_departure_tasks() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR NEW.status <> 'ACCEPTED' THEN
        DELETE FROM rides_schema.departure_follow_ups WHERE ride_id=OLD.ride_id AND rider_id=OLD.user_id;
        UPDATE rides_schema.departure_follow_ups SET assignee_id=NULL
            WHERE ride_id=OLD.ride_id AND assignee_id=OLD.user_id;
    ELSIF NEW.role NOT IN ('CO_LEADER','SWEEP','LEADER') THEN
        UPDATE rides_schema.departure_follow_ups SET assignee_id=NULL
            WHERE ride_id=OLD.ride_id AND assignee_id=OLD.user_id;
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER sync_departure_tasks AFTER DELETE OR UPDATE OF status,role ON rides_schema.ride_participants
    FOR EACH ROW EXECUTE FUNCTION rides_schema.update_departure_tasks();
