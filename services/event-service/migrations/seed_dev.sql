-- Development Seed Data for Events Feature
-- Run ONLY in development: psql -U roadsync -d event_db -f seed_dev.sql

DO $$
DECLARE
    v_festival_cat UUID;
    v_meetup_cat UUID;
    v_hackathon_cat UUID;
    v_charity_cat UUID;
    v_others_cat UUID;
    v_creator UUID := '00000000-0000-0000-0000-000000000001'; -- Dev user
BEGIN

-- Get category IDs
SELECT id INTO v_festival_cat FROM event_categories WHERE name = 'FESTIVAL';
SELECT id INTO v_meetup_cat FROM event_categories WHERE name = 'MEETUP';
SELECT id INTO v_hackathon_cat FROM event_categories WHERE name = 'HACKATHON';
SELECT id INTO v_charity_cat FROM event_categories WHERE name = 'CHARITY';
SELECT id INTO v_others_cat FROM event_categories WHERE name = 'OTHERS';

-- Insert seed events (only if not already seeded)
IF NOT EXISTS (SELECT 1 FROM events WHERE title = 'Kottarakkara Cultural Festival 2026') THEN

-- 1. Festival - Kottarakkara
INSERT INTO events (id, creator_id, title, description, category_id, status, visibility, event_type,
    start_at, end_at, location, location_name, address, city, state, country,
    cover_image_url, capacity, attendee_count, version)
VALUES (
    uuid_generate_v4(), v_creator,
    'Kottarakkara Cultural Festival 2026',
    'Music, art, food and culture — a celebration of our community. Join us for three days of vibrant performances, local cuisine, and cultural exhibitions.',
    v_festival_cat, 'PUBLISHED', 'PUBLIC', 'FESTIVAL',
    NOW() + INTERVAL '2 days' + INTERVAL '17 hours',
    NOW() + INTERVAL '4 days' + INTERVAL '22 hours',
    ST_SetSRID(ST_MakePoint(76.7767, 9.0003), 4326)::geography,
    'Kottarakkara Town Square', 'Kottarakkara, Kollam, Kerala', 'Kottarakkara', 'Kerala', 'India',
    'https://images.unsplash.com/photo-1533174072545-7a4b6ad7a6c3?w=800&auto=format&fit=crop',
    5000, 1247, 1
);

-- 2. Meetup - Kollam
INSERT INTO events (id, creator_id, title, description, category_id, status, visibility, event_type,
    start_at, end_at, location, location_name, address, city, state, country,
    cover_image_url, capacity, attendee_count, version)
VALUES (
    uuid_generate_v4(), v_creator,
    'Tech & Innovation Meetup',
    'Network with builders, creators and tech enthusiasts. Share ideas, collaborate on projects, and learn from industry leaders in a relaxed setting.',
    v_meetup_cat, 'PUBLISHED', 'PUBLIC', 'MEETUP',
    NOW() + INTERVAL '8 days' + INTERVAL '10 hours',
    NOW() + INTERVAL '8 days' + INTERVAL '14 hours',
    ST_SetSRID(ST_MakePoint(76.6141, 8.8932), 4326)::geography,
    'Kollam Innovation Hub', 'Civil Station Rd, Kollam, Kerala', 'Kollam', 'Kerala', 'India',
    'https://images.unsplash.com/photo-1515187029135-18ee286d815b?w=800&auto=format&fit=crop',
    200, 320, 1
);

-- 3. Hackathon - Trivandrum
INSERT INTO events (id, creator_id, title, description, category_id, status, visibility, event_type,
    start_at, end_at, location, location_name, address, city, state, country,
    cover_image_url, capacity, attendee_count, version)
VALUES (
    uuid_generate_v4(), v_creator,
    'Kerala Student Hackathon 2026',
    'Build solutions for a better tomorrow. Open for all students. 24-hour hackathon with mentors, prizes worth ₹5L, and exciting challenges across AI, sustainability, and healthcare.',
    v_hackathon_cat, 'PUBLISHED', 'PUBLIC', 'HACKATHON',
    NOW() + INTERVAL '14 days' + INTERVAL '9 hours',
    NOW() + INTERVAL '15 days' + INTERVAL '9 hours',
    ST_SetSRID(ST_MakePoint(76.9366, 8.5241), 4326)::geography,
    'Technopark Phase 1', 'Technopark Rd, Trivandrum, Kerala', 'Trivandrum', 'Kerala', 'India',
    'https://images.unsplash.com/photo-1504384308090-c894fdcc538d?w=800&auto=format&fit=crop',
    500, 540, 1
);

-- 4. Charity - Kollam
INSERT INTO events (id, creator_id, title, description, category_id, status, visibility, event_type,
    start_at, end_at, location, location_name, address, city, state, country,
    cover_image_url, capacity, attendee_count, version)
VALUES (
    uuid_generate_v4(), v_creator,
    'Food for All — Charity Drive',
    'Join us to support underprivileged communities. Volunteers needed for food preparation, packaging, and distribution. All are welcome — bring your family and friends.',
    v_charity_cat, 'PUBLISHED', 'PUBLIC', 'CHARITY',
    NOW() + INTERVAL '16 days' + INTERVAL '8 hours',
    NOW() + INTERVAL '16 days' + INTERVAL '14 hours',
    ST_SetSRID(ST_MakePoint(76.6000, 8.9000), 4326)::geography,
    'Kollam Community Center', 'Chinnakada, Kollam, Kerala', 'Kollam', 'Kerala', 'India',
    'https://images.unsplash.com/photo-1593113598332-cd288d649433?w=800&auto=format&fit=crop',
    300, 210, 1
);

-- 5. Others - Kottarakkara
INSERT INTO events (id, creator_id, title, description, category_id, status, visibility, event_type,
    start_at, end_at, location, location_name, address, city, state, country,
    cover_image_url, capacity, attendee_count, version)
VALUES (
    uuid_generate_v4(), v_creator,
    'Young Artists Showcase',
    'A platform for emerging artists to showcase their work. Paintings, sculptures, digital art and more. Free entry for all. Light refreshments served.',
    v_others_cat, 'PUBLISHED', 'PUBLIC', 'OTHERS',
    NOW() + INTERVAL '23 days' + INTERVAL '16 hours',
    NOW() + INTERVAL '23 days' + INTERVAL '21 hours',
    ST_SetSRID(ST_MakePoint(76.7700, 9.0050), 4326)::geography,
    'Kottarakkara Arts Centre', 'Town Hall Rd, Kottarakkara, Kerala', 'Kottarakkara', 'Kerala', 'India',
    'https://images.unsplash.com/photo-1541367777708-7905fe3296c0?w=800&auto=format&fit=crop',
    150, 89, 1
);

-- 6. Festival - Punalur
INSERT INTO events (id, creator_id, title, description, category_id, status, visibility, event_type,
    start_at, end_at, location, location_name, address, city, state, country,
    cover_image_url, capacity, attendee_count, version)
VALUES (
    uuid_generate_v4(), v_creator,
    'Punalur River Festival',
    'Celebrate the Kallada river with boat races, folk performances, and nature walks along the scenic riverside. A family-friendly celebration of local heritage.',
    v_festival_cat, 'PUBLISHED', 'PUBLIC', 'FESTIVAL',
    NOW() + INTERVAL '30 days' + INTERVAL '15 hours',
    NOW() + INTERVAL '32 days' + INTERVAL '20 hours',
    ST_SetSRID(ST_MakePoint(76.9252, 9.0024), 4326)::geography,
    'Punalur Riverside', 'River Road, Punalur, Kerala', 'Punalur', 'Kerala', 'India',
    'https://images.unsplash.com/photo-1567620905732-2d1ec7ab7445?w=800&auto=format&fit=crop',
    2000, 678, 1
);

-- 7. Meetup - Trivandrum
INSERT INTO events (id, creator_id, title, description, category_id, status, visibility, event_type,
    start_at, end_at, location, location_name, address, city, state, country,
    cover_image_url, capacity, attendee_count, version)
VALUES (
    uuid_generate_v4(), v_creator,
    'Founders & Startup Meetup TVM',
    'Monthly gathering of founders, investors, and startup enthusiasts in Trivandrum. Pitch your idea, find co-founders, and get feedback from experienced mentors.',
    v_meetup_cat, 'PUBLISHED', 'PUBLIC', 'MEETUP',
    NOW() + INTERVAL '5 days' + INTERVAL '18 hours',
    NOW() + INTERVAL '5 days' + INTERVAL '21 hours',
    ST_SetSRID(ST_MakePoint(76.9500, 8.5000), 4326)::geography,
    'CoWork Trivandrum', 'MG Road, Trivandrum, Kerala', 'Trivandrum', 'Kerala', 'India',
    'https://images.unsplash.com/photo-1556761175-b413da4baf72?w=800&auto=format&fit=crop',
    100, 145, 1
);

-- 8. Charity - Punalur
INSERT INTO events (id, creator_id, title, description, category_id, status, visibility, event_type,
    start_at, end_at, location, location_name, address, city, state, country,
    cover_image_url, capacity, attendee_count, version)
VALUES (
    uuid_generate_v4(), v_creator,
    'Blood Donation Camp — Punalur',
    'Save a life. Donate blood. Organized by Punalur Lions Club in association with Government Medical College. Free health checkup for all donors.',
    v_charity_cat, 'PUBLISHED', 'PUBLIC', 'CHARITY',
    NOW() + INTERVAL '3 days' + INTERVAL '9 hours',
    NOW() + INTERVAL '3 days' + INTERVAL '17 hours',
    ST_SetSRID(ST_MakePoint(76.9300, 9.0030), 4326)::geography,
    'Lions Club Hall', 'Punalur Jn, Punalur, Kerala', 'Punalur', 'Kerala', 'India',
    'https://images.unsplash.com/photo-1615461066841-6116e61058f4?w=800&auto=format&fit=crop',
    NULL, 180, 1
);

-- 9. Hackathon - Kottarakkara
INSERT INTO events (id, creator_id, title, description, category_id, status, visibility, event_type,
    start_at, end_at, location, location_name, address, city, state, country,
    cover_image_url, capacity, attendee_count, version)
VALUES (
    uuid_generate_v4(), v_creator,
    'GreenTech Hackathon Kottarakkara',
    'Build tech solutions for environmental challenges. Focus areas: clean energy, waste management, smart agriculture. Teams of 2-5. Prizes and incubation opportunities.',
    v_hackathon_cat, 'PUBLISHED', 'PUBLIC', 'HACKATHON',
    NOW() + INTERVAL '21 days' + INTERVAL '9 hours',
    NOW() + INTERVAL '22 days' + INTERVAL '18 hours',
    ST_SetSRID(ST_MakePoint(76.7780, 9.0020), 4326)::geography,
    'Kottarakkara Engineering College', 'College Road, Kottarakkara, Kerala', 'Kottarakkara', 'Kerala', 'India',
    'https://images.unsplash.com/photo-1517048676732-d65bc937f952?w=800&auto=format&fit=crop',
    200, 167, 1
);

-- 10. Others - Kollam
INSERT INTO events (id, creator_id, title, description, category_id, status, visibility, event_type,
    start_at, end_at, location, location_name, address, city, state, country,
    cover_image_url, capacity, attendee_count, version)
VALUES (
    uuid_generate_v4(), v_creator,
    'Photography Walk — Kollam Port',
    'Join fellow photographers on a guided walk through historic Kollam Port. Capture the fishing boats, colonial architecture, and vibrant market scenes. All skill levels welcome.',
    v_others_cat, 'PUBLISHED', 'PUBLIC', 'OTHERS',
    NOW() + INTERVAL '10 days' + INTERVAL '7 hours',
    NOW() + INTERVAL '10 days' + INTERVAL '11 hours',
    ST_SetSRID(ST_MakePoint(76.5900, 8.8870), 4326)::geography,
    'Kollam Port Entrance', 'Port Road, Kollam, Kerala', 'Kollam', 'Kerala', 'India',
    'https://images.unsplash.com/photo-1471341971476-ae15ff5dd4ea?w=800&auto=format&fit=crop',
    40, 28, 1
);

END IF;
END $$;
