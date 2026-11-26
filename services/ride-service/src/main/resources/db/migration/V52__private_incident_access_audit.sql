-- Keep only identifiers and the bounded history of private reviewer access.
CREATE TABLE rides_schema.club_incident_access (
    report_id uuid NOT NULL REFERENCES rides_schema.club_incidents(id) ON DELETE CASCADE,
    club_id uuid NOT NULL,
    reviewer_id uuid NOT NULL,
    access_day date NOT NULL,
    first_read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    last_read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    read_count bigint NOT NULL DEFAULT 1,
    PRIMARY KEY (report_id, reviewer_id, access_day),
    FOREIGN KEY (club_id, reviewer_id) REFERENCES rides_schema.club_members(club_id, user_id) ON DELETE CASCADE
);
CREATE INDEX incident_access_expiry ON rides_schema.club_incident_access(last_read_at);
