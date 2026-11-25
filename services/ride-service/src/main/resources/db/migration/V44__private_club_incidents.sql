CREATE TABLE rides_schema.club_incidents (
    id uuid PRIMARY KEY,
    club_id uuid NOT NULL REFERENCES rides_schema.clubs ON DELETE CASCADE,
    reporter_id uuid NOT NULL,
    subject_id uuid,
    reviewer_id uuid,
    alternate boolean NOT NULL,
    category text NOT NULL CHECK (category IN ('UNSAFE_RIDING','HARASSMENT','NEAR_MISS')),
    description text NOT NULL CHECK (length(description) BETWEEN 1 AND 3000),
    response text CHECK (length(response) BETWEEN 1 AND 3000),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    responded_at timestamptz,
    CHECK (reviewer_id <> reporter_id AND reviewer_id IS DISTINCT FROM subject_id OR reviewer_id IS NULL),
    CHECK ((response IS NULL) = (responded_at IS NULL)),
    FOREIGN KEY (club_id,reporter_id) REFERENCES rides_schema.club_members ON DELETE CASCADE,
    FOREIGN KEY (club_id,reviewer_id) REFERENCES rides_schema.club_members ON DELETE SET NULL (reviewer_id)
);
CREATE INDEX club_reports_by_reporter ON rides_schema.club_incidents(club_id,reporter_id);
CREATE INDEX club_reports_by_reviewer ON rides_schema.club_incidents(club_id,reviewer_id);

-- Revocation survives a later promotion or re-admission. The reporter may choose another reviewer.
CREATE FUNCTION rides_schema.revoke_incident_reviewer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE rides_schema.club_incidents SET reviewer_id=NULL
      WHERE club_id=OLD.club_id AND reviewer_id=OLD.user_id
      AND (NEW.status <> 'ACCEPTED' OR (NOT alternate AND NEW.role NOT IN ('OWNER','ORGANIZER')));
    RETURN NEW;
END $$;
CREATE TRIGGER revoke_incident_reviewer AFTER UPDATE OF status,role ON rides_schema.club_members
  FOR EACH ROW EXECUTE FUNCTION rides_schema.revoke_incident_reviewer();
