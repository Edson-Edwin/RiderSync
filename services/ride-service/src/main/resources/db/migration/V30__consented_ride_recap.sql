CREATE TABLE rides_schema.ride_arrivals (
    ride_id uuid NOT NULL REFERENCES rides_schema.rides ON DELETE CASCADE,
    user_id uuid NOT NULL,
    reported_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (ride_id,user_id)
);

CREATE TABLE rides_schema.ride_recaps (
    ride_id uuid PRIMARY KEY REFERENCES rides_schema.rides ON DELETE CASCADE,
    revision uuid NOT NULL DEFAULT gen_random_uuid(),
    planned_km double precision CHECK(planned_km>0),
    planned_stops integer CHECK(planned_stops>=0),
    link_token uuid UNIQUE
);

CREATE TABLE rides_schema.ride_recap_voters (
    ride_id uuid NOT NULL REFERENCES rides_schema.ride_recaps ON DELETE CASCADE,
    user_id uuid NOT NULL,
    approved_revision uuid,
    PRIMARY KEY (ride_id,user_id)
);

CREATE TABLE rides_schema.ride_recap_photos (
    ride_id uuid NOT NULL,
    user_id uuid NOT NULL,
    id uuid NOT NULL,
    media_type text NOT NULL CHECK(media_type IN ('image/jpeg','image/png')),
    image bytea NOT NULL CHECK(octet_length(image) BETWEEN 1 AND 327680),
    PRIMARY KEY(ride_id,id),
    FOREIGN KEY(ride_id,user_id) REFERENCES rides_schema.ride_recap_voters ON DELETE CASCADE
);

-- A changed audience requires a new recap and a new review of every photograph.
CREATE FUNCTION rides_schema.discard_recap_on_membership_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP IN ('UPDATE','DELETE') THEN
        IF OLD.status='ACCEPTED' THEN
            DELETE FROM rides_schema.ride_recaps WHERE ride_id=OLD.ride_id;
            DELETE FROM rides_schema.ride_arrivals WHERE ride_id=OLD.ride_id AND user_id=OLD.user_id;
        END IF;
    END IF;
    IF TG_OP IN ('UPDATE','INSERT') THEN
        IF NEW.status='ACCEPTED' THEN DELETE FROM rides_schema.ride_recaps WHERE ride_id=NEW.ride_id; END IF;
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER discard_recap_member_change AFTER UPDATE OF ride_id,user_id,status ON rides_schema.ride_participants
FOR EACH ROW WHEN ((NEW.ride_id,NEW.user_id,NEW.status) IS DISTINCT FROM (OLD.ride_id,OLD.user_id,OLD.status))
EXECUTE FUNCTION rides_schema.discard_recap_on_membership_change();
CREATE TRIGGER discard_recap_enrollment AFTER INSERT OR DELETE ON rides_schema.ride_participants
FOR EACH ROW EXECUTE FUNCTION rides_schema.discard_recap_on_membership_change();

CREATE FUNCTION rides_schema.discard_changed_ride_recap() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM rides_schema.ride_recaps WHERE ride_id=OLD.id;
    RETURN NULL;
END $$;
CREATE TRIGGER discard_changed_ride_recap AFTER UPDATE OF creator_id,status ON rides_schema.rides FOR EACH ROW
WHEN ((NEW.creator_id,NEW.status) IS DISTINCT FROM (OLD.creator_id,OLD.status))
EXECUTE FUNCTION rides_schema.discard_changed_ride_recap();

CREATE INDEX ride_recap_voters_by_user ON rides_schema.ride_recap_voters(user_id);
CREATE INDEX ride_arrivals_by_user ON rides_schema.ride_arrivals(user_id);
