DO $$
DECLARE
    v_owner_1 UUID := 'f6fb48b9-1461-4dd2-90bc-43d45d8c3953'; -- Test User 1
    v_owner_2 UUID := 'f47befce-7e1b-4c99-96de-d04a0d472fec'; -- Test User 2
    v_moto_1 UUID := uuid_generate_v4();
    v_moto_2 UUID := uuid_generate_v4();
    v_moto_3 UUID := uuid_generate_v4();
    v_moto_4 UUID := uuid_generate_v4();
    v_moto_5 UUID := uuid_generate_v4();
BEGIN

-- 1. Insert Rental Owners
INSERT INTO rental_schema.rental_owners (user_id, business_name, phone, email, bio, status, is_verified)
VALUES
(v_owner_1, 'Kollam Bikes', '+91 9876543210', 'user1@ridersync.com', 'Premium bike rentals in Kollam.', 'ACTIVE', true),
(v_owner_2, NULL, '+91 9876543211', 'user2@ridersync.com', 'Individual owner renting my spare bike.', 'ACTIVE', true)
ON CONFLICT (user_id) DO NOTHING;

-- 2. Insert Rental Listings
INSERT INTO rental_schema.rental_listings (
    id, motorcycle_id, owner_user_id, listing_type, status,
    location, hourly_price, daily_price, monthly_price,
    make, model, year, displacement_cc, bike_title, primary_image_url, description
) VALUES
-- Bike 1 (Kollam)
(
    uuid_generate_v4(), v_moto_1, v_owner_1, 'INDIVIDUAL', 'ACTIVE',
    ST_SetSRID(ST_MakePoint(76.5900, 8.8870), 4326)::geography,
    200, 1500, 30000,
    'Royal Enfield', 'Himalayan 450', 2024, 452, 'Adventure ready Himalayan 450',
    'https://images.unsplash.com/photo-1558981403-c5f9899a28bc?w=800&auto=format&fit=crop',
    'Perfect for touring and off-roading. Well maintained.'
),
-- Bike 2 (Trivandrum)
(
    uuid_generate_v4(), v_moto_2, v_owner_1, 'INDIVIDUAL', 'ACTIVE',
    ST_SetSRID(ST_MakePoint(76.9366, 8.5241), 4326)::geography,
    150, 1000, 25000,
    'Honda', 'CB350 RS', 2023, 350, 'Smooth city cruiser CB350 RS',
    'https://images.unsplash.com/photo-1599819811279-d5064cb14c11?w=800&auto=format&fit=crop',
    'Great for city rides and short weekend trips.'
),
-- Bike 3 (Kottarakkara)
(
    uuid_generate_v4(), v_moto_3, v_owner_2, 'INDIVIDUAL', 'ACTIVE',
    ST_SetSRID(ST_MakePoint(76.7780, 9.0020), 4326)::geography,
    100, 800, 20000,
    'TVS', 'Apache RTR 200', 2022, 200, 'Sporty Apache RTR 200 4V',
    'https://images.unsplash.com/photo-1568772585407-9361fa114170?w=800&auto=format&fit=crop',
    'Aggressive street fighter. Very nimble.'
),
-- Bike 4 (Karunagappally)
(
    uuid_generate_v4(), v_moto_4, v_owner_1, 'INDIVIDUAL', 'ACTIVE',
    ST_SetSRID(ST_MakePoint(76.5312, 9.0531), 4326)::geography,
    300, 2500, 60000,
    'Kawasaki', 'Ninja 400', 2023, 400, 'Green Ninja 400 ABS',
    'https://images.unsplash.com/photo-1621004128082-9694e09f7a77?w=800&auto=format&fit=crop',
    'Track ready machine, available for rent.'
),
-- Bike 5 (Punalur)
(
    uuid_generate_v4(), v_moto_5, v_owner_2, 'INDIVIDUAL', 'ACTIVE',
    ST_SetSRID(ST_MakePoint(76.9252, 9.0024), 4326)::geography,
    120, 900, 22000,
    'Bajaj', 'Dominar 400', 2021, 373, 'Touring modified Dominar',
    'https://images.unsplash.com/photo-1590435348873-4f9faeb227d8?w=800&auto=format&fit=crop',
    'Comes with saddle stays and top box.'
);

END $$;
