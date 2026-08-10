CREATE SCHEMA IF NOT EXISTS rides_schema;

CREATE TABLE IF NOT EXISTS rides_schema.rides (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    creator_id UUID NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT,
    status VARCHAR(50) DEFAULT 'PUBLISHED',
    total_distance_km DOUBLE PRECISION DEFAULT 0.0,
    estimated_duration_min DOUBLE PRECISION DEFAULT 0.0,
    start_location_name VARCHAR(255),
    end_location_name VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS rides_schema.waypoints (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id UUID NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    sequence_order INTEGER NOT NULL,
    location_name VARCHAR(255),
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    is_stopover BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS rides_schema.ride_participants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id UUID NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    role VARCHAR(50) DEFAULT 'RIDER',
    status VARCHAR(50) DEFAULT 'ACCEPTED',
    joined_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (ride_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_rides_creator ON rides_schema.rides(creator_id);
CREATE INDEX IF NOT EXISTS idx_waypoints_ride_id ON rides_schema.waypoints(ride_id);
CREATE INDEX IF NOT EXISTS idx_ride_participants_user ON rides_schema.ride_participants(user_id);
