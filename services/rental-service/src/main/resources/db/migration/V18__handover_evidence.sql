CREATE TABLE rental_schema.handover_evidence_windows (
    booking_id uuid PRIMARY KEY REFERENCES rental_schema.bookings ON DELETE CASCADE,
    returned_at timestamptz,
    expires_at timestamptz,
    erased_at timestamptz
);
CREATE INDEX handover_due_for_erasure ON rental_schema.handover_evidence_windows(expires_at,booking_id)
    WHERE erased_at IS NULL AND expires_at IS NOT NULL;

CREATE TABLE rental_schema.handover_revisions (
    booking_id uuid REFERENCES rental_schema.bookings ON DELETE CASCADE,
    stage text CHECK(stage IN ('PICKUP','RETURN')),
    revision integer CHECK(revision > 0),
    recorded_by text NOT NULL CHECK(recorded_by IN ('RENTER','OWNER')),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    fuel_percent integer NOT NULL CHECK(fuel_percent BETWEEN 0 AND 100),
    odometer_km integer NOT NULL CHECK(odometer_km BETWEEN 0 AND 9999999),
    equipment text NOT NULL CHECK(length(equipment) BETWEEN 1 AND 500),
    damage text NOT NULL CHECK(length(damage) BETWEEN 1 AND 500),
    photo_ids uuid[] NOT NULL DEFAULT '{}' CHECK(cardinality(photo_ids)<=4),
    PRIMARY KEY(booking_id,stage,revision)
);
CREATE TABLE rental_schema.handover_acknowledgments (
    booking_id uuid,
    stage text,
    revision integer,
    party text CHECK(party IN ('RENTER','OWNER')),
    acknowledged_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(booking_id,stage,revision,party),
    FOREIGN KEY(booking_id,stage,revision) REFERENCES rental_schema.handover_revisions ON DELETE CASCADE
);
CREATE TABLE rental_schema.handover_disputes (
    case_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    booking_id uuid PRIMARY KEY REFERENCES rental_schema.bookings ON DELETE CASCADE,
    status text NOT NULL CHECK(status IN ('OPEN','ESCALATED','RESOLVED')),
    stage text NOT NULL,
    revision integer NOT NULL,
    assigned_reviewer uuid,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    escalated_at timestamptz,
    resolved_at timestamptz,
    FOREIGN KEY(booking_id,stage,revision) REFERENCES rental_schema.handover_revisions ON DELETE CASCADE
);
CREATE INDEX handover_support_queue ON rental_schema.handover_disputes(assigned_reviewer,escalated_at,booking_id)
    WHERE status='ESCALATED';
CREATE TABLE rental_schema.handover_dispute_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    booking_id uuid NOT NULL,
    case_id uuid NOT NULL,
    stage text NOT NULL,
    revision integer NOT NULL,
    action text NOT NULL CHECK(action IN ('OPENED','ESCALATED','CLAIMED','UNASSIGNED','RESPONDED','RESOLVED')),
    response_id uuid,
    by_party text NOT NULL CHECK(by_party IN ('RENTER','OWNER','REVIEWER','SYSTEM')),
    note text CHECK(length(note) BETWEEN 1 AND 1000),
    at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY(booking_id,stage,revision) REFERENCES rental_schema.handover_revisions ON DELETE CASCADE
);
-- Only the current case occupies the booking's support queue slot. Every history
-- entry keeps its original case and evidence reference until evidence expires.
CREATE FUNCTION rental_schema.pin_handover_case() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    SELECT d.case_id,d.stage,d.revision INTO STRICT NEW.case_id,NEW.stage,NEW.revision
        FROM rental_schema.handover_disputes d WHERE d.booking_id=NEW.booking_id;
    RETURN NEW;
END $$;
CREATE TRIGGER pin_handover_case BEFORE INSERT ON rental_schema.handover_dispute_history
    FOR EACH ROW EXECUTE FUNCTION rental_schema.pin_handover_case();
CREATE UNIQUE INDEX handover_disputed_evidence ON rental_schema.handover_dispute_history(booking_id,stage,revision)
    WHERE action='OPENED';
CREATE UNIQUE INDEX handover_retry_response ON rental_schema.handover_dispute_history(case_id,response_id)
    WHERE response_id IS NOT NULL;
CREATE FUNCTION rental_schema.record_handover_unassignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO rental_schema.handover_dispute_history(booking_id,action,by_party)
    VALUES(NEW.booking_id,'UNASSIGNED','SYSTEM');
    RETURN NULL;
END $$;
CREATE TRIGGER handover_unassigned AFTER UPDATE OF assigned_reviewer ON rental_schema.handover_disputes
    FOR EACH ROW WHEN (NEW.status='ESCALATED' AND OLD.assigned_reviewer IS NOT NULL AND NEW.assigned_reviewer IS NULL)
    EXECUTE FUNCTION rental_schema.record_handover_unassignment();
CREATE INDEX handover_case_history ON rental_schema.handover_dispute_history(booking_id,id);

-- Fixes are new revisions or responses. Retention removes entire records; it never rewrites a signed statement.
CREATE FUNCTION rental_schema.reject_handover_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Submit a new handover revision or dispute response' USING ERRCODE='23514';
END $$;
CREATE TRIGGER immutable_handover_revision BEFORE UPDATE ON rental_schema.handover_revisions
    FOR EACH ROW EXECUTE FUNCTION rental_schema.reject_handover_rewrite();
CREATE TRIGGER immutable_handover_ack BEFORE UPDATE ON rental_schema.handover_acknowledgments
    FOR EACH ROW EXECUTE FUNCTION rental_schema.reject_handover_rewrite();
CREATE TRIGGER immutable_handover_history BEFORE UPDATE ON rental_schema.handover_dispute_history
    FOR EACH ROW EXECUTE FUNCTION rental_schema.reject_handover_rewrite();

-- Platform account deletion retains pseudonymous booking identities. Recheck them
-- against the live identity store when these services share PostgreSQL. Split
-- deployments use the rental service's verified JWT identity and authority.
CREATE FUNCTION rental_schema.handover_actor_enabled(actor uuid, needs_admin boolean) RETURNS boolean
LANGUAGE plpgsql STABLE AS $$
DECLARE allowed boolean;
BEGIN
    IF actor IS NULL THEN RETURN false; END IF;
    IF to_regclass('auth_schema.users') IS NULL THEN RETURN true; END IF;
    EXECUTE 'SELECT EXISTS(SELECT FROM auth_schema.users u WHERE u.id=$1 AND u.is_active AND (NOT $2 OR u.role=''ROLE_ADMIN''))'
        INTO allowed USING actor,needs_admin;
    RETURN allowed;
END $$;

-- A disputed return is compared against the pickup both parties accepted.
CREATE FUNCTION rental_schema.handover_case_evidence(target uuid)
RETURNS TABLE(stage text,revision integer) LANGUAGE sql STABLE AS $$
    SELECT d.stage,d.revision FROM rental_schema.handover_disputes d WHERE d.booking_id=target
    UNION ALL
    SELECT a.stage,a.revision FROM rental_schema.handover_acknowledgments a
    JOIN rental_schema.handover_disputes d ON d.booking_id=a.booking_id AND d.stage='RETURN'
    WHERE a.booking_id=target AND a.stage='PICKUP'
    GROUP BY a.stage,a.revision HAVING count(*)=2
$$;

-- Return can be documented even when the owner has yet to update the booking status.
-- An unresolved dispute suspends expiry. Unknown legacy terminal dates have no active evidence window.
CREATE FUNCTION rental_schema.handover_evidence_expires(target uuid) RETURNS timestamptz
LANGUAGE sql STABLE AS $$
    SELECT CASE
        WHEN w.erased_at IS NOT NULL THEN w.erased_at
        WHEN d.status IN ('OPEN','ESCALATED') THEN NULL
        WHEN w.returned_at IS NULL AND b.status NOT IN ('COMPLETED','CANCELLED','EXPIRED') THEN NULL
        ELSE greatest(d.resolved_at,least(w.returned_at,(
                SELECT min(h.changed_at) FROM rental_schema.booking_status_history h
                WHERE h.booking_id=target AND h.status IN ('COMPLETED','CANCELLED','EXPIRED')
            )), '0001-01-01 UTC'::timestamptz) + interval '30 days'
        END
    FROM rental_schema.bookings b
    LEFT JOIN rental_schema.handover_evidence_windows w ON w.booking_id=b.id
    LEFT JOIN rental_schema.handover_disputes d ON d.booking_id=b.id
    WHERE b.id=target
$$;

-- Only handovers with stored evidence need a cleanup job entry.
CREATE FUNCTION rental_schema.refresh_handover_deadline() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE rental_schema.handover_evidence_windows
    SET expires_at=rental_schema.handover_evidence_expires(NEW.booking_id)
    WHERE booking_id=NEW.booking_id AND erased_at IS NULL;
    RETURN NULL;
END $$;
CREATE TRIGGER handover_terminal_deadline AFTER INSERT ON rental_schema.booking_status_history
    FOR EACH ROW WHEN(NEW.status IN ('COMPLETED','CANCELLED','EXPIRED'))
    EXECUTE FUNCTION rental_schema.refresh_handover_deadline();
CREATE TRIGGER handover_dispute_deadline AFTER INSERT OR UPDATE OF status ON rental_schema.handover_disputes
    FOR EACH ROW EXECUTE FUNCTION rental_schema.refresh_handover_deadline();

DO $$ BEGIN
    IF to_regprocedure('auth_schema.install_account_guard(regclass,text[])') IS NOT NULL THEN
        PERFORM auth_schema.install_account_guard('rental_schema.handover_disputes'::regclass,ARRAY['assigned_reviewer']);
    END IF;
END $$;
