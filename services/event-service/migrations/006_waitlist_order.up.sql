-- Event edits, cancellations and signups check for the oldest waiting riders.
CREATE INDEX idx_event_attendees_waitlist ON event_attendees (event_id, created_at, user_id)
WHERE status = 'WAITLISTED';
