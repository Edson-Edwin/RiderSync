-- Each row is an immutable revision. A rider's newest revision is their current instruction.
CREATE TABLE rides_schema.rejoin_events (
    revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ride_id uuid NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    plan_id uuid NOT NULL,
    actor_id uuid,
    status text NOT NULL CHECK (status IN ('REQUESTED','PROPOSED','ACCEPTED','DECLINED','CANCELLED','ARRIVED')),
    waypoint_id uuid,
    stop_name text,
    latitude double precision,
    longitude double precision,
    note varchar(400),
    response_note varchar(400),
    proposed_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((waypoint_id IS NULL AND stop_name IS NULL AND latitude IS NULL AND longitude IS NULL AND proposed_at IS NULL)
        OR (waypoint_id IS NOT NULL AND stop_name IS NOT NULL AND latitude IS NOT NULL AND longitude IS NOT NULL
            AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180 AND proposed_at IS NOT NULL)),
    CHECK (status NOT IN ('PROPOSED','ACCEPTED','DECLINED','ARRIVED') OR waypoint_id IS NOT NULL)
);
CREATE INDEX rejoin_latest ON rides_schema.rejoin_events(ride_id,user_id,revision DESC);
CREATE INDEX rejoin_ride_revision ON rides_schema.rejoin_events(ride_id,revision DESC);

CREATE VIEW rides_schema.current_rejoin_plans AS
    SELECT DISTINCT ON (ride_id,user_id) * FROM rides_schema.rejoin_events ORDER BY ride_id,user_id,revision DESC;

CREATE FUNCTION rides_schema.cancel_rejoin_targets(ride uuid, rider uuid, reason text) RETURNS void AS $$
    INSERT INTO rides_schema.rejoin_events(ride_id,user_id,plan_id,actor_id,status,waypoint_id,stop_name,latitude,longitude,note,response_note,proposed_at)
        SELECT ride_id,user_id,plan_id,NULLIF(current_setting('rides.actor',true),'')::uuid,'CANCELLED',
               waypoint_id,stop_name,latitude,longitude,note,reason,proposed_at
        FROM rides_schema.current_rejoin_plans WHERE ride_id=ride AND (rider IS NULL OR user_id=rider)
            AND status IN ('REQUESTED','PROPOSED','ACCEPTED')
$$ LANGUAGE SQL;

CREATE FUNCTION rides_schema.cancel_removed_rejoin_rider() RETURNS trigger AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM rides_schema.rides WHERE id=OLD.ride_id FOR UPDATE) THEN RETURN NULL; END IF;
    PERFORM rides_schema.cancel_rejoin_targets(OLD.ride_id,OLD.user_id,'Rider is no longer an accepted participant.');
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER cancel_deleted_rejoin_member AFTER DELETE ON rides_schema.ride_participants
    FOR EACH ROW WHEN (OLD.status='ACCEPTED') EXECUTE FUNCTION rides_schema.cancel_removed_rejoin_rider();
CREATE TRIGGER cancel_unaccepted_rejoin_member AFTER UPDATE OF status ON rides_schema.ride_participants
    FOR EACH ROW WHEN (OLD.status='ACCEPTED' AND NEW.status IS DISTINCT FROM 'ACCEPTED') EXECUTE FUNCTION rides_schema.cancel_removed_rejoin_rider();

CREATE FUNCTION rides_schema.close_rejoin_plans() RETURNS trigger AS $$
BEGIN
    PERFORM rides_schema.cancel_rejoin_targets(NEW.id,NULL,'The ride is no longer active.');
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER close_ended_rejoin_plans AFTER UPDATE OF status ON rides_schema.rides
    FOR EACH ROW WHEN (OLD.status='ACTIVE' AND NEW.status IS DISTINCT FROM 'ACTIVE') EXECUTE FUNCTION rides_schema.close_rejoin_plans();

-- Route editing can replace all waypoint IDs in one transaction. Keep a fixed
-- agreement when an identically named stop still exists at exactly its agreed
-- coordinates. A moved, renamed or deleted stop requires a fresh proposal.
CREATE FUNCTION rides_schema.invalidate_changed_rejoin_stop() RETURNS trigger AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM rides_schema.rides WHERE id=OLD.ride_id AND status='ACTIVE' FOR UPDATE) THEN RETURN NULL; END IF;
    INSERT INTO rides_schema.rejoin_events(ride_id,user_id,plan_id,status,waypoint_id,stop_name,latitude,longitude,note,response_note,proposed_at)
        SELECT p.ride_id,p.user_id,p.plan_id,'CANCELLED',p.waypoint_id,p.stop_name,p.latitude,p.longitude,p.note,
               'The agreed stop changed or was removed. Ask for a new fixed stop.',p.proposed_at
        FROM rides_schema.current_rejoin_plans p
        WHERE p.ride_id=OLD.ride_id AND p.status IN ('PROPOSED','ACCEPTED')
            AND p.latitude=OLD.latitude AND p.longitude=OLD.longitude
            AND NOT EXISTS (SELECT 1 FROM rides_schema.waypoints w WHERE w.ride_id=p.ride_id
                AND w.latitude=p.latitude AND w.longitude=p.longitude
                AND coalesce(nullif(btrim(w.location_name),''),'Stop '||(w.sequence_order+1))=p.stop_name);
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER rejoin_stop_changed AFTER DELETE OR UPDATE ON rides_schema.waypoints
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION rides_schema.invalidate_changed_rejoin_stop();
