CREATE TABLE rides_schema.roll_calls (
    ride_id uuid PRIMARY KEY REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    phase text NOT NULL CHECK (phase IN ('DEPARTURE','CHECKPOINT','FINISH')),
    checkpoint_name text,
    checkpoint_number integer NOT NULL DEFAULT 0
);

CREATE TABLE rides_schema.roll_call_members (
    ride_id uuid NOT NULL REFERENCES rides_schema.roll_calls(ride_id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    rsvp text NOT NULL DEFAULT 'UNKNOWN' CHECK (rsvp IN ('UNKNOWN','GOING','LATE','NOT_GOING')),
    departure_confirmed boolean NOT NULL DEFAULT false,
    last_checkpoint integer NOT NULL DEFAULT -1,
    finished boolean NOT NULL DEFAULT false,
    left_early boolean NOT NULL DEFAULT false,
    membership_active boolean NOT NULL DEFAULT true,
    last_observed_at timestamptz,
    PRIMARY KEY (ride_id,user_id)
);

CREATE TABLE rides_schema.roll_call_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ride_id uuid NOT NULL REFERENCES rides_schema.roll_calls(ride_id) ON DELETE CASCADE,
    actor_id uuid,
    user_id uuid,
    action text NOT NULL,
    phase text NOT NULL,
    checkpoint_name text,
    checkpoint_number integer NOT NULL,
    note text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX roll_call_history_ride ON rides_schema.roll_call_history(ride_id,id DESC);

CREATE FUNCTION rides_schema.roll_call_unaccounted(ride uuid) RETURNS bigint AS $$
    SELECT count(*) FROM rides_schema.roll_call_members m
    JOIN rides_schema.roll_calls c USING (ride_id)
    WHERE c.ride_id=ride AND NOT m.left_early AND m.rsvp<>'NOT_GOING'
        AND CASE c.phase
            WHEN 'DEPARTURE' THEN NOT m.departure_confirmed AND m.rsvp<>'LATE'
            WHEN 'CHECKPOINT' THEN m.last_checkpoint<>c.checkpoint_number
            WHEN 'FINISH' THEN NOT m.finished
        END
$$ LANGUAGE SQL STABLE;

-- Ride and roll call mutations use the same ride lock. Account deletion may
-- also remove memberships directly through a foreign key.
CREATE FUNCTION rides_schema.sync_roll_call_membership() RETURNS trigger AS $$
DECLARE
    ride uuid;
    rider uuid;
    actor uuid := NULLIF(current_setting('rides.actor',true),'')::uuid;
    joined boolean;
    ride_status text;
    change text;
BEGIN
    IF TG_OP='UPDATE' AND (OLD.status='ACCEPTED')=(NEW.status='ACCEPTED') THEN RETURN NULL; END IF;
    IF TG_OP='DELETE' THEN
        IF OLD.status<>'ACCEPTED' THEN RETURN NULL; END IF;
        ride:=OLD.ride_id; rider:=OLD.user_id; joined:=false;
    ELSE
        IF TG_OP='INSERT' AND NEW.status<>'ACCEPTED' THEN RETURN NULL; END IF;
        ride:=NEW.ride_id; rider:=NEW.user_id; joined:=(NEW.status='ACCEPTED');
    END IF;
    SELECT r.status INTO ride_status FROM rides_schema.rides r JOIN rides_schema.roll_calls c ON c.ride_id=r.id
        WHERE r.id=ride FOR UPDATE OF r;
    IF NOT FOUND OR ride_status IN ('CANCELLED','COMPLETED') THEN RETURN NULL; END IF;
    IF joined THEN
        INSERT INTO rides_schema.roll_call_members(ride_id,user_id) VALUES (ride,rider)
        ON CONFLICT (ride_id,user_id) DO UPDATE SET membership_active=true
            WHERE NOT roll_call_members.membership_active;
        IF NOT FOUND THEN RETURN NULL; END IF;
        change:='MEMBER_JOINED';
    ELSE
        IF ride_status IN ('PLANNED','PUBLISHED') THEN
            DELETE FROM rides_schema.roll_call_members WHERE ride_id=ride AND user_id=rider;
        ELSE
            UPDATE rides_schema.roll_call_members SET membership_active=false,
                last_observed_at=(SELECT observed_at FROM rides_schema.ride_location_snapshots WHERE ride_id=ride AND user_id=rider)
                WHERE ride_id=ride AND user_id=rider;
        END IF;
        IF NOT FOUND THEN RETURN NULL; END IF;
        change:=CASE WHEN actor=rider THEN 'MEMBER_LEFT' ELSE 'MEMBER_REMOVED' END;
    END IF;
    INSERT INTO rides_schema.roll_call_history(ride_id,actor_id,user_id,action,phase,checkpoint_name,checkpoint_number)
        SELECT ride_id,actor,rider,change,phase,checkpoint_name,checkpoint_number FROM rides_schema.roll_calls WHERE ride_id=ride;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER roll_call_membership AFTER INSERT OR UPDATE OF status OR DELETE ON rides_schema.ride_participants
    FOR EACH ROW EXECUTE FUNCTION rides_schema.sync_roll_call_membership();

CREATE FUNCTION rides_schema.audit_roll_call_lifecycle() RETURNS trigger AS $$
BEGIN
    INSERT INTO rides_schema.roll_call_history(ride_id,actor_id,action,phase,checkpoint_name,checkpoint_number)
        SELECT ride_id,NULLIF(current_setting('rides.actor',true),'')::uuid,'RIDE_' || NEW.status,phase,checkpoint_name,checkpoint_number
        FROM rides_schema.roll_calls WHERE ride_id=NEW.id;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER roll_call_lifecycle AFTER UPDATE OF status ON rides_schema.rides
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION rides_schema.audit_roll_call_lifecycle();

CREATE FUNCTION rides_schema.roll_call_transition_error(ride uuid,target text) RETURNS text AS $$
    SELECT CASE
        WHEN target='ACTIVE' AND (r.status NOT IN ('PLANNED','PUBLISHED') OR c.phase<>'DEPARTURE') THEN 'The ride cannot start from this stage.'
        WHEN target='ACTIVE' AND rides_schema.roll_call_unaccounted(ride)>0 THEN 'Departure check-in is incomplete. Contact missing riders, or ask them to RSVP late or not going.'
        WHEN target='COMPLETED' AND (r.status<>'ACTIVE' OR c.phase<>'FINISH') THEN 'Open final check-out in roll call before ending the ride.'
        WHEN target='COMPLETED' AND rides_schema.roll_call_unaccounted(ride)>0 THEN 'Final check-out is incomplete. Contact missing riders and confirm their finish or intentional departure.'
        WHEN target NOT IN ('ACTIVE','COMPLETED','CANCELLED') AND target<>r.status THEN 'A ride with roll call cannot move back to an earlier stage.'
    END
    FROM rides_schema.roll_calls c JOIN rides_schema.rides r ON c.ride_id=r.id WHERE c.ride_id=ride
$$ LANGUAGE SQL STABLE;
