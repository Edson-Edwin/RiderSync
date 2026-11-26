CREATE OR REPLACE FUNCTION rides_schema.update_departure_tasks() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='DELETE' OR NEW.status<>'ACCEPTED' THEN
        -- Keep active-ride work visible until leadership resolves it. Discard personal notes.
        IF EXISTS (SELECT FROM rides_schema.rides WHERE id=OLD.ride_id AND status='ACTIVE')
           AND EXISTS (SELECT FROM rides_schema.roll_call_members WHERE ride_id=OLD.ride_id AND user_id=OLD.user_id) THEN
            UPDATE rides_schema.departure_follow_ups SET note='Reconcile former rider in roll call.'
              WHERE ride_id=OLD.ride_id AND rider_id=OLD.user_id AND NOT resolved;
            DELETE FROM rides_schema.departure_follow_ups WHERE ride_id=OLD.ride_id AND rider_id=OLD.user_id AND resolved;
        ELSE
            DELETE FROM rides_schema.departure_follow_ups WHERE ride_id=OLD.ride_id AND rider_id=OLD.user_id;
        END IF;
        UPDATE rides_schema.departure_follow_ups SET assignee_id=NULL WHERE ride_id=OLD.ride_id AND assignee_id=OLD.user_id;
    ELSIF NEW.role NOT IN ('CO_LEADER','SWEEP','LEADER') THEN
        UPDATE rides_schema.departure_follow_ups SET assignee_id=NULL WHERE ride_id=OLD.ride_id AND assignee_id=OLD.user_id;
    END IF;
    RETURN NULL;
END $$;

-- Older revisions already dropped the task and its note. Restore a neutral task for unresolved active riders.
INSERT INTO rides_schema.departure_follow_ups(ride_id,id,rider_id,note)
SELECT m.ride_id,gen_random_uuid(),m.user_id,'Reconcile former rider in roll call.'
FROM rides_schema.roll_call_members m JOIN rides_schema.rides r ON r.id=m.ride_id
JOIN rides_schema.roll_calls c ON c.ride_id=m.ride_id
WHERE NOT m.membership_active AND r.status='ACTIVE' AND NOT m.left_early AND m.rsvp<>'NOT_GOING'
  AND CASE c.phase WHEN 'DEPARTURE' THEN NOT m.departure_confirmed AND m.rsvp<>'LATE'
                   WHEN 'CHECKPOINT' THEN m.last_checkpoint<>c.checkpoint_number
                   ELSE NOT m.finished END
  AND NOT EXISTS(SELECT FROM rides_schema.departure_follow_ups f
                 WHERE f.ride_id=m.ride_id AND f.rider_id=m.user_id AND NOT f.resolved);

-- Officer-only history survives ordinary membership departure; Auth erases both fields on account deletion.
ALTER TABLE rides_schema.club_role_audit
    DROP CONSTRAINT club_role_audit_club_id_actor_id_fkey,
    DROP CONSTRAINT club_role_audit_club_id_target_id_fkey,
    ADD COLUMN actor_name text, ADD COLUMN target_name text;
UPDATE rides_schema.club_role_audit h SET actor_name=m.display_name FROM rides_schema.club_members m
 WHERE h.club_id=m.club_id AND h.actor_id=m.user_id;
UPDATE rides_schema.club_role_audit h SET target_name=m.display_name FROM rides_schema.club_members m
 WHERE h.club_id=m.club_id AND h.target_id=m.user_id;
CREATE FUNCTION rides_schema.snapshot_role_audit_names() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    SELECT display_name INTO NEW.actor_name FROM rides_schema.club_members WHERE club_id=NEW.club_id AND user_id=NEW.actor_id;
    SELECT display_name INTO NEW.target_name FROM rides_schema.club_members WHERE club_id=NEW.club_id AND user_id=NEW.target_id;
    RETURN NEW;
END $$;
CREATE TRIGGER snapshot_role_audit_names BEFORE INSERT ON rides_schema.club_role_audit
    FOR EACH ROW EXECUTE FUNCTION rides_schema.snapshot_role_audit_names();

-- Open proposals cancel when their proposer loses trip eligibility. Final allocations remain immutable.
CREATE TABLE rides_schema.club_expense_cancellations (
    expense_id uuid PRIMARY KEY, club_id uuid NOT NULL REFERENCES rides_schema.clubs ON DELETE CASCADE,
    cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp(), reason text NOT NULL
);
CREATE FUNCTION rides_schema.cancel_departing_proposals() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    club uuid;
    trip uuid;
BEGIN
    IF TG_TABLE_NAME='club_members' THEN
        club:=OLD.club_id;
    ELSE
        trip:=OLD.ride_id;
        -- Removing a redundant participant row does not revoke ride-owner access.
        IF EXISTS (SELECT FROM rides_schema.rides WHERE id=trip AND creator_id=OLD.user_id) THEN
            IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
        END IF;
    END IF;
    WITH cancelled AS (
        DELETE FROM rides_schema.club_expenses e WHERE e.created_by=OLD.user_id AND e.closed_at IS NULL
            AND (e.club_id=club OR e.ride_id=trip) RETURNING id,club_id)
    INSERT INTO rides_schema.club_expense_cancellations(expense_id,club_id,reason)
        SELECT id,club_id,'Proposer left the trip or club' FROM cancelled
        WHERE EXISTS (SELECT FROM rides_schema.clubs c WHERE c.id=cancelled.club_id);
    IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER cancel_departing_proposals BEFORE DELETE ON rides_schema.club_members
    FOR EACH ROW EXECUTE FUNCTION rides_schema.cancel_departing_proposals();
CREATE TRIGGER cancel_revoked_proposals BEFORE UPDATE OF status ON rides_schema.club_members
    FOR EACH ROW WHEN (OLD.status='ACCEPTED' AND NEW.status<>'ACCEPTED')
    EXECUTE FUNCTION rides_schema.cancel_departing_proposals();
CREATE TRIGGER cancel_departing_proposals BEFORE DELETE ON rides_schema.ride_participants
    FOR EACH ROW EXECUTE FUNCTION rides_schema.cancel_departing_proposals();
CREATE TRIGGER cancel_revoked_proposals BEFORE UPDATE OF status ON rides_schema.ride_participants
    FOR EACH ROW WHEN (OLD.status='ACCEPTED' AND NEW.status<>'ACCEPTED')
    EXECUTE FUNCTION rides_schema.cancel_departing_proposals();
WITH cancelled AS (
    DELETE FROM rides_schema.club_expenses e WHERE e.closed_at IS NULL AND NOT EXISTS (
        SELECT FROM rides_schema.club_ledger_trip_members t WHERE t.club_id=e.club_id AND t.ride_id=e.ride_id AND t.user_id=e.created_by)
    RETURNING id,club_id)
INSERT INTO rides_schema.club_expense_cancellations(expense_id,club_id,reason)
    SELECT id,club_id,'Proposer no longer eligible at migration' FROM cancelled;


-- Both direct Auth cleanup and the shared-schema account trigger call this single erasure hook.
CREATE OR REPLACE FUNCTION rides_schema.remove_club_account(account uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF rides_schema.club_ownership_blocks_deletion(account) THEN
        RAISE EXCEPTION 'Another accepted member must accept club ownership before this account can be deleted.'
            USING ERRCODE='23514',CONSTRAINT='club_owner_transfer_required';
    END IF;
    -- Only clubs without another accepted member can be dissolved. Ownership
    -- offers have no effect on roles until the target accepts explicitly.
    DELETE FROM rides_schema.clubs WHERE owner_id=account;
    DELETE FROM rides_schema.club_members WHERE user_id=account;
    UPDATE rides_schema.club_incidents SET subject_id=NULL WHERE subject_id=account;
    UPDATE rides_schema.club_role_audit SET actor_id=NULL,actor_name=NULL WHERE actor_id=account;
    UPDATE rides_schema.club_role_audit SET target_id=NULL,target_name=NULL WHERE target_id=account;
    DELETE FROM rides_schema.departure_follow_ups WHERE rider_id=account;
    UPDATE rides_schema.club_activity SET actor_id=NULL WHERE actor_id=account;
    UPDATE rides_schema.clubs SET created_by=NULL WHERE created_by=account;
END $$;

