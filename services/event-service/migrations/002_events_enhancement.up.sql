-- Migration 002: Events Enhancement
-- Adds bookmarks, fixes categories, adds cover_image_url, adds sort indexes

-- Step 1: Clean up motorcycle-specific categories, keep community ones
DELETE FROM event_categories 
WHERE name IN ('GROUP_RIDE', 'RALLY', 'WORKSHOP', 'COMMUNITY');

-- Ensure the 5 required categories exist with correct names
INSERT INTO event_categories (name, description) VALUES
  ('FESTIVAL', 'Festivals, cultural events, music, art and food events'),
  ('MEETUP', 'Community meetups, networking and casual gatherings'),
  ('HACKATHON', 'Tech hackathons, coding challenges and innovation events'),
  ('CHARITY', 'Charity drives, fundraisers and community service events'),
  ('OTHERS', 'Other community events')
ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description;

-- Step 2: Add cover_image_url column (simpler than UUID reference for MVP)
ALTER TABLE events ADD COLUMN IF NOT EXISTS cover_image_url TEXT;

-- Step 3: Rename event_type to use normalized category names
-- Update existing records to use correct type names
UPDATE events SET event_type = 'OTHERS' WHERE event_type IN ('COMMUNITY', 'OTHER', 'RALLY', 'WORKSHOP', 'GROUP_RIDE');

-- Step 4: Create event_bookmarks table
CREATE TABLE IF NOT EXISTS event_bookmarks (
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id  UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_bookmarks_user ON event_bookmarks(user_id);

-- Step 5: Add index on creator_id for "my events"
CREATE INDEX IF NOT EXISTS idx_events_creator ON events(creator_id);

-- Step 6: Add index on event_type for category filtering
CREATE INDEX IF NOT EXISTS idx_events_type ON events(event_type);

-- Step 7: Add index on created_at for newest sorting
CREATE INDEX IF NOT EXISTS idx_events_created_at ON events(created_at);

-- Step 8: Add index on attendee_count for popular sorting
CREATE INDEX IF NOT EXISTS idx_events_attendee_count ON events(attendee_count);

-- Step 9: Add index for city-based popular locations
CREATE INDEX IF NOT EXISTS idx_events_city ON events(city);
