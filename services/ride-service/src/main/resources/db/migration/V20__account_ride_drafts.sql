-- Keep the revision when the payload is discarded or published. A disconnected
-- editor can then distinguish an empty draft from the version it last saw.
CREATE TABLE rides_schema.ride_drafts (
    owner_id uuid PRIMARY KEY,
    revision bigint NOT NULL CHECK (revision > 0),
    draft jsonb CHECK (jsonb_typeof(draft) = 'object'),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE rides_schema.ride_draft_publications (
    owner_id uuid NOT NULL REFERENCES rides_schema.ride_drafts(owner_id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    draft_revision bigint NOT NULL,
    ride_id uuid NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    PRIMARY KEY (owner_id, request_id),
    UNIQUE (owner_id, draft_revision)
);
CREATE INDEX draft_publication_by_ride ON rides_schema.ride_draft_publications(ride_id);

DO $$ BEGIN
    IF to_regclass('auth_schema.users') IS NOT NULL THEN
        ALTER TABLE rides_schema.ride_drafts ADD FOREIGN KEY(owner_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;
    END IF;
END $$;
