ALTER TABLE rides_schema.ride_participants
    ADD COLUMN invited_by uuid,
    ADD COLUMN invited_at timestamptz;

-- Older invitations have no recorded sender. The current owner may differ
-- from the original inviter, so leave those rows unattributed.
DO $$
BEGIN
    IF to_regclass('auth_schema.users') IS NOT NULL THEN
        ALTER TABLE rides_schema.ride_participants ADD CONSTRAINT participant_inviter_account
            FOREIGN KEY (invited_by) REFERENCES auth_schema.users(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE INDEX participant_inviter_lookup
    ON rides_schema.ride_participants(invited_by) WHERE invited_by IS NOT NULL;
