CREATE TABLE rides_schema.club_duties (
    club_id uuid NOT NULL,
    user_id uuid NOT NULL,
    duty text NOT NULL CHECK (duty IN ('MEMBERSHIP','ROUTES','VOLUNTEERS','TREASURER')),
    expires_at timestamptz,
    PRIMARY KEY (club_id, user_id, duty),
    FOREIGN KEY (club_id, user_id) REFERENCES rides_schema.club_members ON DELETE CASCADE
);

CREATE TABLE rides_schema.club_role_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    club_id uuid NOT NULL REFERENCES rides_schema.clubs ON DELETE CASCADE,
    actor_id uuid, target_id uuid,
    action text NOT NULL, duty text NOT NULL, expires_at timestamptz,
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (club_id, actor_id) REFERENCES rides_schema.club_members ON DELETE SET NULL (actor_id),
    FOREIGN KEY (club_id, target_id) REFERENCES rides_schema.club_members ON DELETE SET NULL (target_id)
);
CREATE INDEX club_role_history ON rides_schema.club_role_audit(club_id, id DESC);

CREATE TABLE rides_schema.club_volunteer_tasks (
    club_id uuid NOT NULL,
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    task varchar(240) NOT NULL CHECK (btrim(task)<>''),
    completed boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (club_id, id),
    FOREIGN KEY (club_id, user_id) REFERENCES rides_schema.club_members ON DELETE CASCADE
);

CREATE FUNCTION rides_schema.clear_club_duties_after_removal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM rides_schema.club_duties WHERE club_id=NEW.club_id AND user_id=NEW.user_id;
    DELETE FROM rides_schema.club_volunteer_tasks WHERE club_id=NEW.club_id AND user_id=NEW.user_id;
    RETURN NEW;
END $$;
CREATE TRIGGER clear_club_duties_after_removal AFTER UPDATE OF status ON rides_schema.club_members
    FOR EACH ROW WHEN (OLD.status='ACCEPTED' AND NEW.status<>'ACCEPTED')
    EXECUTE FUNCTION rides_schema.clear_club_duties_after_removal();
