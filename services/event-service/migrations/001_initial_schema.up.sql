CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE event_categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(100) UNIQUE NOT NULL,
    description TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Insert default categories based on prompt requirements
INSERT INTO event_categories (name, description) VALUES
('MEETUP', 'Casual motorcycle meetups'),
('GROUP_RIDE', 'Organized group rides'),
('RALLY', 'Large scale bike rallies'),
('WORKSHOP', 'Maintenance and riding workshops'),
('HACKATHON', 'Tech and engineering events'),
('CHARITY', 'Charity and fundraising rides'),
('FESTIVAL', 'Motorcycle festivals'),
('COMMUNITY', 'General community gatherings'),
('OTHER', 'Other event types');

CREATE TABLE events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    creator_id UUID NOT NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    category_id UUID NOT NULL REFERENCES event_categories(id),
    status VARCHAR(30) NOT NULL, -- DRAFT, PUBLISHED, ONGOING, COMPLETED, CANCELLED, DELETED
    visibility VARCHAR(30) NOT NULL, -- PUBLIC, PRIVATE, UNLISTED
    event_type VARCHAR(50) NOT NULL, -- Corresponds to category name for easy querying
    start_at TIMESTAMPTZ NOT NULL,
    end_at TIMESTAMPTZ,
    
    -- Geospatial Data (Geography for accurate distance calculation)
    location GEOGRAPHY(Point, 4326) NOT NULL,
    location_name VARCHAR(255),
    address TEXT,
    city VARCHAR(120),
    state VARCHAR(120),
    country VARCHAR(120),
    
    cover_image_id UUID,
    capacity INTEGER,
    attendee_count INTEGER NOT NULL DEFAULT 0,
    
    version BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,

    CONSTRAINT valid_capacity CHECK (capacity IS NULL OR capacity > 0),
    CONSTRAINT valid_dates CHECK (end_at IS NULL OR end_at > start_at)
);

CREATE INDEX idx_events_location ON events USING GIST(location);
CREATE INDEX idx_events_title_trgm ON events USING GIN(title gin_trgm_ops);
CREATE INDEX idx_events_start_at ON events(start_at);
CREATE INDEX idx_events_status_visibility ON events(status, visibility);

CREATE TABLE event_attendees (
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    status VARCHAR(30) NOT NULL, -- GOING, WAITLISTED, CANCELLED
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (event_id, user_id)
);
CREATE INDEX idx_attendees_user ON event_attendees(user_id);

CREATE TABLE event_outbox (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    aggregate_type VARCHAR(100) NOT NULL,
    aggregate_id UUID NOT NULL,
    event_type VARCHAR(100) NOT NULL,
    payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at TIMESTAMPTZ,
    retry_count INT NOT NULL DEFAULT 0
);
CREATE INDEX idx_outbox_unpublished ON event_outbox(published_at) WHERE published_at IS NULL;
