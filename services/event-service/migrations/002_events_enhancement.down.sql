-- Rollback Migration 002
DROP TABLE IF EXISTS event_bookmarks;
DROP INDEX IF EXISTS idx_bookmarks_user;
DROP INDEX IF EXISTS idx_events_creator;
DROP INDEX IF EXISTS idx_events_type;
DROP INDEX IF EXISTS idx_events_created_at;
DROP INDEX IF EXISTS idx_events_attendee_count;
DROP INDEX IF EXISTS idx_events_city;
ALTER TABLE events DROP COLUMN IF EXISTS cover_image_url;
