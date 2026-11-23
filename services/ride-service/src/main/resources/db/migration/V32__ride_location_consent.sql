CREATE TABLE rides_schema.ride_location_grants (
    ride_id uuid NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    grant_id uuid NOT NULL,
    granted_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    ended boolean NOT NULL DEFAULT false,
    PRIMARY KEY (ride_id,user_id,grant_id)
);
CREATE UNIQUE INDEX ride_current_location_grant
    ON rides_schema.ride_location_grants(ride_id,user_id) WHERE NOT ended;

CREATE FUNCTION rides_schema.group_location_member(r uuid,u uuid) RETURNS boolean
    LANGUAGE sql STABLE AS $$
    SELECT rides_schema.bike_choice_account_active(u) AND EXISTS(
        SELECT FROM rides_schema.rides ride WHERE ride.id=r AND ride.status='ACTIVE' AND (
            ride.creator_id=u OR EXISTS(SELECT FROM rides_schema.ride_participants p
                WHERE p.ride_id=ride.id AND p.user_id=u AND p.status='ACCEPTED')
        )
    )
$$;

CREATE FUNCTION rides_schema.end_ride_location_grants() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE rides_schema.ride_location_grants SET ended=true WHERE ride_id=OLD.id AND NOT ended;
    RETURN NULL;
END $$;
CREATE TRIGGER end_ride_location_grants AFTER UPDATE OF status,creator_id ON rides_schema.rides FOR EACH ROW
WHEN ((OLD.status,OLD.creator_id) IS DISTINCT FROM (NEW.status,NEW.creator_id))
EXECUTE FUNCTION rides_schema.end_ride_location_grants();

CREATE FUNCTION rides_schema.end_participant_location_grants() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status='ACCEPTED' THEN
        UPDATE rides_schema.ride_location_grants SET ended=true WHERE ride_id=OLD.ride_id AND user_id=OLD.user_id AND NOT ended;
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER end_participant_location_on_removal AFTER DELETE ON rides_schema.ride_participants
FOR EACH ROW EXECUTE FUNCTION rides_schema.end_participant_location_grants();
CREATE TRIGGER end_participant_location_on_change AFTER UPDATE OF status,ride_id,user_id ON rides_schema.ride_participants
FOR EACH ROW WHEN ((OLD.status,OLD.ride_id,OLD.user_id) IS DISTINCT FROM (NEW.status,NEW.ride_id,NEW.user_id))
EXECUTE FUNCTION rides_schema.end_participant_location_grants();
