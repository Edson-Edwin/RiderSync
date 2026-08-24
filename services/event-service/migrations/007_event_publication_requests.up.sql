CREATE TABLE event_publication_requests (
    creator_id UUID NOT NULL,
    request_key VARCHAR(128) NOT NULL,
    fingerprint BYTEA NOT NULL,
    event_id UUID UNIQUE REFERENCES events(id) ON DELETE CASCADE,
    response JSONB,
    PRIMARY KEY (creator_id, request_key)
);

-- Both ordinary deletion and account erasure soft-delete the event. Remove
-- the original response, keeping the key so a retry cannot recreate it.
CREATE FUNCTION forget_deleted_event_publication() RETURNS trigger AS $$
BEGIN
    UPDATE event_publication_requests SET response = NULL WHERE event_id = NEW.id;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path FROM CURRENT;

CREATE TRIGGER forget_deleted_event_publication
AFTER UPDATE OF status ON events FOR EACH ROW
WHEN (NEW.status = 'DELETED' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION forget_deleted_event_publication();
