CREATE SCHEMA IF NOT EXISTS rental_schema;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE rental_schema.agencies (
    id UUID PRIMARY KEY,
    owner_user_id UUID NOT NULL,
    name VARCHAR(255) NOT NULL,
    contact_info VARCHAR(255),
    location GEOGRAPHY(Point, 4326),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE rental_schema.rental_listings (
    id UUID PRIMARY KEY,
    motorcycle_id UUID NOT NULL,
    owner_user_id UUID NOT NULL,
    agency_id UUID REFERENCES rental_schema.agencies(id),
    listing_type VARCHAR(50) NOT NULL,
    status VARCHAR(50) NOT NULL,
    location GEOGRAPHY(Point, 4326),
    hourly_price NUMERIC(10, 2),
    daily_price NUMERIC(10, 2),
    monthly_price NUMERIC(10, 2),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_listing_type CHECK (
        (listing_type = 'INDIVIDUAL' AND agency_id IS NULL) OR
        (listing_type = 'AGENCY' AND agency_id IS NOT NULL)
    )
);

CREATE TABLE rental_schema.rental_listing_photos (
    id UUID PRIMARY KEY,
    listing_id UUID NOT NULL REFERENCES rental_schema.rental_listings(id) ON DELETE CASCADE,
    media_url VARCHAR(2048) NOT NULL,
    display_order INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE rental_schema.bookings (
    id UUID PRIMARY KEY,
    listing_id UUID NOT NULL REFERENCES rental_schema.rental_listings(id),
    renter_user_id UUID NOT NULL,
    rental_period TSTZRANGE NOT NULL,
    status VARCHAR(50) NOT NULL,
    payment_status VARCHAR(50) NOT NULL,
    pricing_unit VARCHAR(50) NOT NULL,
    unit_price NUMERIC(10, 2) NOT NULL,
    total_amount NUMERIC(10, 2) NOT NULL,
    idempotency_key VARCHAR(255) UNIQUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    EXCLUDE USING gist (
        listing_id WITH =,
        rental_period WITH &&
    ) WHERE (status IN ('PENDING', 'CONFIRMED', 'ACTIVE'))
);

CREATE TABLE rental_schema.outbox_events (
    id UUID PRIMARY KEY,
    aggregate_type VARCHAR(255) NOT NULL,
    aggregate_id VARCHAR(255) NOT NULL,
    event_type VARCHAR(255) NOT NULL,
    payload TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
