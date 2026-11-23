CREATE TABLE rides_schema.ride_moderation_removals (
    ride_id uuid NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    PRIMARY KEY (ride_id,user_id)
);
CREATE INDEX ride_moderation_removals_by_user ON rides_schema.ride_moderation_removals(user_id);

DO $$
BEGIN
    IF to_regclass('auth_schema.users') IS NOT NULL THEN
        ALTER TABLE rides_schema.ride_moderation_removals
            ADD FOREIGN KEY (user_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;
    END IF;
END
$$;
