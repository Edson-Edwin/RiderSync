-- V6: Allow base64 image strings by changing primary_image_url to TEXT
ALTER TABLE rental_schema.rental_listings ALTER COLUMN primary_image_url TYPE TEXT;
