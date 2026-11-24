CREATE TABLE rides_schema.clubs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name varchar(80) NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
    owner_id uuid NOT NULL,
    created_by uuid,
    request_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (created_by,request_id)
);
CREATE UNIQUE INDEX unique_club_name ON rides_schema.clubs(lower(name));
CREATE INDEX clubs_by_owner ON rides_schema.clubs(owner_id);
CREATE TABLE rides_schema.club_members (
    club_id uuid NOT NULL REFERENCES rides_schema.clubs ON DELETE CASCADE,
    user_id uuid NOT NULL, display_name varchar(120) NOT NULL,
    status text NOT NULL CHECK(status IN ('REQUESTED','INVITED','ACCEPTED','REMOVED')),
    role text NOT NULL DEFAULT 'MEMBER' CHECK(role IN ('OWNER','ORGANIZER','MEMBER')),
    notification_frequency text NOT NULL DEFAULT 'ALL' CHECK(notification_frequency IN ('ALL','DAILY','MUTED')),
    joined_at timestamptz, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK(status='ACCEPTED' OR role='MEMBER'),
    PRIMARY KEY(club_id,user_id)
);
CREATE UNIQUE INDEX club_sole_owner ON rides_schema.club_members(club_id) WHERE role='OWNER';
CREATE INDEX club_members_by_account ON rides_schema.club_members(user_id,club_id);
CREATE TABLE rides_schema.club_transfer_offers (
    club_id uuid PRIMARY KEY,
    offered_by uuid NOT NULL,
    target_id uuid NOT NULL CHECK(target_id<>offered_by),
    FOREIGN KEY(club_id,offered_by) REFERENCES rides_schema.club_members ON DELETE CASCADE,
    FOREIGN KEY(club_id,target_id) REFERENCES rides_schema.club_members ON DELETE CASCADE
);
CREATE TABLE rides_schema.club_activity (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    club_id uuid NOT NULL REFERENCES rides_schema.clubs ON DELETE CASCADE,
    actor_id uuid,kind varchar(64) NOT NULL,message varchar(400) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX club_activity_by_club ON rides_schema.club_activity(club_id,id DESC);
CREATE INDEX club_activity_by_actor ON rides_schema.club_activity(actor_id) WHERE actor_id IS NOT NULL;
CREATE TABLE rides_schema.club_notices (
    activity_id bigint NOT NULL REFERENCES rides_schema.club_activity ON DELETE CASCADE,
    club_id uuid NOT NULL,user_id uuid NOT NULL,
    frequency text NOT NULL CHECK(frequency IN ('ALL','DAILY')),
    PRIMARY KEY(activity_id,user_id),
    FOREIGN KEY(club_id,user_id) REFERENCES rides_schema.club_members ON DELETE CASCADE
);
CREATE INDEX club_notices_inbox ON rides_schema.club_notices(club_id,user_id,activity_id DESC);

-- Record an activity once and capture each accepted member's delivery choice
-- at event time. Rejoining or unmuting must not deliver older notices.
CREATE FUNCTION rides_schema.add_club_activity(club uuid,actor uuid,event_kind text,event_message text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE event_id bigint;
BEGIN
    INSERT INTO rides_schema.club_activity(club_id,actor_id,kind,message)
        VALUES(club,actor,event_kind,event_message) RETURNING id INTO event_id;
    INSERT INTO rides_schema.club_notices(activity_id,club_id,user_id,frequency)
        SELECT event_id,club,m.user_id,m.notification_frequency FROM rides_schema.club_members m
        WHERE m.club_id=club AND m.status='ACCEPTED' AND m.notification_frequency<>'MUTED';
    RETURN event_id;
END $$;

-- All club writers take this account fence before locking a club. A direct
-- DELETE on auth.users already owns the account row; fail for retry if a club
-- writer is ahead of it rather than reversing the lock order and deadlocking.
CREATE FUNCTION rides_schema.club_ownership_blocks_deletion(account uuid) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    IF NOT pg_try_advisory_xact_lock(hashtextextended('account-deletion:'||account::text,0)) THEN
        RAISE EXCEPTION 'Club membership is changing. Retry account deletion.' USING ERRCODE='40001';
    END IF;
    PERFORM 1 FROM rides_schema.clubs WHERE owner_id=account ORDER BY id FOR UPDATE;
    RETURN EXISTS (
        SELECT 1 FROM rides_schema.clubs c JOIN rides_schema.club_members m ON m.club_id=c.id
        WHERE c.owner_id=account AND m.user_id<>account AND m.status='ACCEPTED'
    );
END $$;

CREATE FUNCTION rides_schema.remove_club_account(account uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF rides_schema.club_ownership_blocks_deletion(account) THEN
        RAISE EXCEPTION 'Another accepted member must accept club ownership before this account can be deleted.'
            USING ERRCODE='23514',CONSTRAINT='club_owner_transfer_required';
    END IF;
    -- Only clubs without another accepted member can be dissolved. Ownership
    -- offers have no effect on roles until the target accepts explicitly.
    DELETE FROM rides_schema.clubs WHERE owner_id=account;
    DELETE FROM rides_schema.club_members WHERE user_id=account;
    UPDATE rides_schema.club_activity SET actor_id=NULL WHERE actor_id=account;
    UPDATE rides_schema.clubs SET created_by=NULL WHERE created_by=account;
END $$;

CREATE FUNCTION rides_schema.cleanup_deleted_club_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM rides_schema.remove_club_account(OLD.id);
    RETURN OLD;
END $$;
DO $$ BEGIN
    IF to_regclass('auth_schema.users') IS NOT NULL THEN
        CREATE TRIGGER cleanup_deleted_club_account BEFORE DELETE ON auth_schema.users
            FOR EACH ROW EXECUTE FUNCTION rides_schema.cleanup_deleted_club_account();
        ALTER TABLE rides_schema.clubs ADD FOREIGN KEY(owner_id) REFERENCES auth_schema.users(id);
        ALTER TABLE rides_schema.club_members ADD FOREIGN KEY(user_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;
    END IF;
END $$;
