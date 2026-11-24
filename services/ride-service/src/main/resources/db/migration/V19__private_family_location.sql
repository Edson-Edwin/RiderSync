-- Family points have a separate store and are never part of ride history or group broadcasts.
CREATE TABLE rides_schema.family_share_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id uuid NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    source_id uuid NOT NULL,
    request_id uuid NOT NULL,
    request_digest bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    expires_at timestamptz NOT NULL,
    ended_at timestamptz,
    latitude double precision CHECK (latitude BETWEEN -90 AND 90),
    longitude double precision CHECK (longitude BETWEEN -180 AND 180),
    measured_at timestamptz,
    CHECK ((latitude IS NULL)=(longitude IS NULL) AND (latitude IS NULL)=(measured_at IS NULL)),
    UNIQUE(ride_id,source_id,request_id)
);
CREATE INDEX family_share_expiry ON rides_schema.family_share_sessions(expires_at);
CREATE TABLE rides_schema.family_share_viewers (
    session_id uuid NOT NULL REFERENCES rides_schema.family_share_sessions(id) ON DELETE CASCADE,
    viewer_id uuid NOT NULL,
    email text NOT NULL,
    PRIMARY KEY(session_id,viewer_id)
);
CREATE INDEX family_share_viewer ON rides_schema.family_share_viewers(viewer_id);
-- As in ride V10, a shared deployment can delete account data atomically;
-- standalone deployments additionally check current accounts through auth on reads.
DO $$ BEGIN
    IF to_regclass('auth_schema.users') IS NOT NULL THEN
        ALTER TABLE rides_schema.family_share_sessions ADD FOREIGN KEY(source_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;
        ALTER TABLE rides_schema.family_share_viewers ADD FOREIGN KEY(viewer_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;
    END IF;
END $$;
CREATE VIEW rides_schema.active_family_shares AS
    SELECT s.* FROM rides_schema.family_share_sessions s
    JOIN rides_schema.rides r ON r.id=s.ride_id AND r.status='ACTIVE'
    JOIN rides_schema.ride_participants p ON p.ride_id=s.ride_id AND p.user_id=s.source_id AND p.status='ACCEPTED'
    WHERE s.ended_at IS NULL AND s.expires_at>clock_timestamp()
      AND EXISTS(SELECT 1 FROM rides_schema.family_share_viewers v WHERE v.session_id=s.id);

CREATE FUNCTION rides_schema.end_family_share_on_membership_loss() RETURNS trigger AS $$
BEGIN
    UPDATE rides_schema.family_share_sessions SET ended_at=clock_timestamp(),latitude=NULL,longitude=NULL,measured_at=NULL
      WHERE ride_id=OLD.ride_id AND source_id=OLD.user_id AND ended_at IS NULL;
    DELETE FROM rides_schema.family_share_viewers v USING rides_schema.family_share_sessions s
      WHERE v.session_id=s.id AND s.ride_id=OLD.ride_id AND v.viewer_id=OLD.user_id;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER end_family_member_deleted AFTER DELETE ON rides_schema.ride_participants
    FOR EACH ROW WHEN (OLD.status='ACCEPTED') EXECUTE FUNCTION rides_schema.end_family_share_on_membership_loss();
CREATE TRIGGER end_family_member_removed AFTER UPDATE OF status ON rides_schema.ride_participants
    FOR EACH ROW WHEN (OLD.status='ACCEPTED' AND NEW.status IS DISTINCT FROM 'ACCEPTED') EXECUTE FUNCTION rides_schema.end_family_share_on_membership_loss();
CREATE FUNCTION rides_schema.end_family_share_on_ride_end() RETURNS trigger AS $$
BEGIN
    UPDATE rides_schema.family_share_sessions SET ended_at=clock_timestamp(),latitude=NULL,longitude=NULL,measured_at=NULL
      WHERE ride_id=NEW.id AND ended_at IS NULL;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER end_family_ride AFTER UPDATE OF status ON rides_schema.rides
    FOR EACH ROW WHEN (OLD.status='ACTIVE' AND NEW.status IS DISTINCT FROM 'ACTIVE') EXECUTE FUNCTION rides_schema.end_family_share_on_ride_end();
CREATE FUNCTION rides_schema.stop_family_share_without_viewers() RETURNS trigger AS $$
BEGIN
    UPDATE rides_schema.family_share_sessions SET ended_at=clock_timestamp(),latitude=NULL,longitude=NULL,measured_at=NULL
      WHERE id=OLD.session_id AND ended_at IS NULL AND NOT EXISTS
      (SELECT 1 FROM rides_schema.family_share_viewers WHERE session_id=OLD.session_id);
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER stop_family_empty AFTER DELETE ON rides_schema.family_share_viewers
    FOR EACH ROW EXECUTE FUNCTION rides_schema.stop_family_share_without_viewers();
