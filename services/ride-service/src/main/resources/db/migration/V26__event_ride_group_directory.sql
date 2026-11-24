-- The listing carries separate approvals. A rider's rental is never part of it.
CREATE TABLE rides_schema.event_ride_groups (
    event_id uuid NOT NULL,
    ride_id uuid NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    revision bigint NOT NULL CHECK (revision>0),
    leader_approval uuid,
    organizer_approval uuid,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(event_id,ride_id),
    CHECK (organizer_approval IS NULL OR leader_approval IS NOT NULL)
);
CREATE INDEX event_groups_by_ride ON rides_schema.event_ride_groups(ride_id);
CREATE INDEX event_groups_by_event_time ON rides_schema.event_ride_groups(event_id,updated_at DESC,ride_id);
CREATE FUNCTION rides_schema.withdraw_changed_event_listings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE rides_schema.event_ride_groups SET leader_approval=NULL,organizer_approval=NULL,
        revision=revision+1,updated_at=clock_timestamp()
        WHERE ride_id=NEW.id AND leader_approval IS NOT NULL;
    RETURN NULL;
END $$;
CREATE TRIGGER withdraw_changed_event_listings AFTER UPDATE ON rides_schema.rides
    FOR EACH ROW WHEN (OLD.creator_id IS DISTINCT FROM NEW.creator_id OR OLD.privacy IS DISTINCT FROM NEW.privacy
                       OR OLD.title IS DISTINCT FROM NEW.title OR OLD.scheduled_at IS DISTINCT FROM NEW.scheduled_at
                       OR OLD.immediate_departure IS DISTINCT FROM NEW.immediate_departure
                       OR (OLD.status IS DISTINCT FROM NEW.status AND NEW.status NOT IN ('PUBLISHED','PLANNED')))
    EXECUTE FUNCTION rides_schema.withdraw_changed_event_listings();
