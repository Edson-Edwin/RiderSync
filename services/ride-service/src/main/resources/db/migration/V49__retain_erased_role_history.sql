-- Role events remain part of the ride audit after erasure, with no account identifier.
ALTER TABLE rides_schema.ride_role_history ALTER COLUMN user_id DROP NOT NULL;
