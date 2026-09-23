-- V2: Rental Owner Portal enhancements & vehicle snapshot support

-- 1. Rental Owners table
CREATE TABLE IF NOT EXISTS rental_schema.rental_owners (
    user_id UUID PRIMARY KEY,
    business_name VARCHAR(255),
    phone VARCHAR(50),
    email VARCHAR(255),
    bio TEXT,
    status VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    is_verified BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 2. Vehicle identity snapshot columns in rental_listings
ALTER TABLE rental_schema.rental_listings
    ADD COLUMN IF NOT EXISTS make VARCHAR(100),
    ADD COLUMN IF NOT EXISTS model VARCHAR(100),
    ADD COLUMN IF NOT EXISTS year INTEGER,
    ADD COLUMN IF NOT EXISTS displacement_cc INTEGER,
    ADD COLUMN IF NOT EXISTS bike_title VARCHAR(255),
    ADD COLUMN IF NOT EXISTS primary_image_url VARCHAR(2048),
    ADD COLUMN IF NOT EXISTS description TEXT;

-- 3. Query performance indexes
CREATE INDEX IF NOT EXISTS idx_rental_listings_owner_user_id ON rental_schema.rental_listings(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_rental_listings_status ON rental_schema.rental_listings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_listing_id ON rental_schema.bookings(listing_id);
CREATE INDEX IF NOT EXISTS idx_bookings_renter_user_id ON rental_schema.bookings(renter_user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON rental_schema.bookings(status);
CREATE INDEX IF NOT EXISTS idx_agencies_owner_user_id ON rental_schema.agencies(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_rental_photos_listing_id ON rental_schema.rental_listing_photos(listing_id);
