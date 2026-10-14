-- Keep fresh databases equivalent to installations previously updated by Hibernate.
ALTER TABLE rides_schema.rides ADD COLUMN IF NOT EXISTS vehicle_profile VARCHAR(255) DEFAULT 'motorcycle';
ALTER TABLE rides_schema.ride_participants ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMP WITH TIME ZONE;
