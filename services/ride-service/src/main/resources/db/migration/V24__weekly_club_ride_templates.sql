CREATE TABLE rides_schema.club_ride_series (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    club_id uuid NOT NULL REFERENCES rides_schema.clubs(id) ON DELETE CASCADE,
    created_by uuid,
    request_id uuid,
    source_ride_id uuid,
    first_departure timestamptz NOT NULL,
    weeks smallint NOT NULL CHECK (weeks BETWEEN 1 AND 12),
    template jsonb NOT NULL CHECK (jsonb_typeof(template)='object'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(club_id, created_by, request_id)
);
CREATE INDEX club_series_listing ON rides_schema.club_ride_series(club_id,created_at DESC,id DESC);
CREATE INDEX club_series_creator ON rides_schema.club_ride_series(created_by);
CREATE TABLE rides_schema.club_ride_occurrences (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    series_id uuid NOT NULL REFERENCES rides_schema.club_ride_series(id) ON DELETE CASCADE,
    number smallint NOT NULL CHECK(number BETWEEN 1 AND 12),
    scheduled_at timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'PLANNED' CHECK(status IN ('PLANNED','SKIPPED')),
    revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
    UNIQUE(series_id, number)
);
-- The club keeps its shared calendar after an accepted handover. Erasing an
-- account unlinks the private source ride and any per-author replay key.
CREATE FUNCTION rides_schema.unlink_club_series_author() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.source_ride_id := NULL;
    NEW.request_id := NULL;
    RETURN NEW;
END $$;
CREATE TRIGGER unlink_deleted_club_series_author BEFORE UPDATE OF created_by ON rides_schema.club_ride_series
    FOR EACH ROW WHEN (OLD.created_by IS NOT NULL AND NEW.created_by IS NULL)
    EXECUTE FUNCTION rides_schema.unlink_club_series_author();

DO $$ BEGIN
    IF to_regclass('auth_schema.users') IS NOT NULL THEN
        ALTER TABLE rides_schema.club_ride_series ADD FOREIGN KEY(created_by) REFERENCES auth_schema.users(id) ON DELETE SET NULL;
    END IF;
END $$;
