ALTER TABLE events ADD COLUMN venue_changed_at TIMESTAMPTZ;

-- These event types were offered by the organizer form but had no category row.
INSERT INTO event_categories (name) VALUES ('DJ'), ('PARTY'), ('CONCERT')
ON CONFLICT (name) DO NOTHING;

UPDATE events AS e SET category_id = c.id
FROM event_categories AS c
WHERE e.event_type = c.name AND e.category_id <> c.id;
