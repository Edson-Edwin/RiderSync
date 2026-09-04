CREATE TABLE rides_schema.ride_role_offers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id uuid NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    role text NOT NULL CHECK (role IN ('CO_LEADER','SWEEP','OWNER')),
    UNIQUE (ride_id, user_id)
);
CREATE UNIQUE INDEX ride_unique_role_offer ON rides_schema.ride_role_offers(ride_id, role)
    WHERE role IN ('OWNER','SWEEP');
CREATE UNIQUE INDEX ride_active_sweep ON rides_schema.ride_participants(ride_id)
    WHERE role='SWEEP' AND status='ACCEPTED';

CREATE TABLE rides_schema.ride_role_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ride_id uuid NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    actor_id uuid,
    role text NOT NULL,
    action text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ride_role_history_by_ride ON rides_schema.ride_role_history(ride_id, id DESC);

-- Preserve delegated access from clients which previously used LEADER for an accepted
-- second leader. The ride creator remains the sole owner.
WITH existing_delegates AS (
    UPDATE rides_schema.ride_participants AS member SET role='CO_LEADER'
    FROM rides_schema.rides AS ride
    WHERE member.ride_id=ride.id AND member.user_id<>ride.creator_id
        AND member.status='ACCEPTED' AND member.role='LEADER'
    RETURNING member.ride_id,member.user_id
)
INSERT INTO rides_schema.ride_role_history(ride_id,user_id,role,action)
    SELECT ride_id,user_id,'CO_LEADER','MIGRATED' FROM existing_delegates;

-- Also handles account removal through the shared auth database's cascading FK.
CREATE FUNCTION rides_schema.expire_departing_member_roles() RETURNS trigger AS $$
DECLARE
    actor uuid := NULLIF(current_setting('rides.actor', true), '')::uuid;
BEGIN
    IF EXISTS (SELECT 1 FROM rides_schema.rides WHERE id=OLD.ride_id) THEN
        WITH expired AS (
            DELETE FROM rides_schema.ride_role_offers WHERE ride_id=OLD.ride_id AND user_id=OLD.user_id
            RETURNING ride_id,user_id,role
        )
        INSERT INTO rides_schema.ride_role_history(ride_id,user_id,actor_id,role,action)
            SELECT ride_id,user_id,actor,role,'CANCELLED' FROM expired;
        IF OLD.status='ACCEPTED' AND OLD.role IN ('CO_LEADER','SWEEP') THEN
            INSERT INTO rides_schema.ride_role_history(ride_id,user_id,actor_id,role,action)
                VALUES (OLD.ride_id,OLD.user_id,actor,OLD.role,'REVOKED');
        END IF;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER expire_deleted_member_roles AFTER DELETE ON rides_schema.ride_participants
    FOR EACH ROW EXECUTE FUNCTION rides_schema.expire_departing_member_roles();
