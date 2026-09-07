ALTER TABLE rides_schema.rides 
ADD COLUMN IF NOT EXISTS privacy VARCHAR(20) DEFAULT 'PUBLIC',
ADD COLUMN IF NOT EXISTS join_code VARCHAR(15) UNIQUE;

CREATE INDEX IF NOT EXISTS idx_rides_join_code ON rides_schema.rides(join_code);
