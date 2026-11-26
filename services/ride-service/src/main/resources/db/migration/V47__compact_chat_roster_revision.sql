CREATE TABLE rides_schema.chat_roster_revisions (
    ride_id uuid PRIMARY KEY REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    revision bigint NOT NULL
);

-- Keep this counter outside rides. Ending a ride may update participants inside a
-- ride lifecycle trigger; the nested operation cannot rewrite the original ride row.
CREATE FUNCTION rides_schema.bump_chat_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ride uuid;
BEGIN
    IF TG_OP='UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NULL; END IF;
    IF TG_TABLE_NAME='rides' THEN ride:=NEW.id;
    ELSIF TG_OP='DELETE' THEN ride:=OLD.ride_id;
    ELSE ride:=NEW.ride_id; END IF;
    INSERT INTO rides_schema.chat_roster_revisions AS current(ride_id,revision)
      SELECT id,1 FROM rides_schema.rides WHERE id=ride
      ON CONFLICT (ride_id) DO UPDATE SET revision=current.revision+1;
    RETURN NULL;
END $$;

CREATE TRIGGER bump_chat_ride_revision AFTER UPDATE ON rides_schema.rides
    FOR EACH ROW EXECUTE FUNCTION rides_schema.bump_chat_revision();
CREATE TRIGGER bump_chat_roster_revision AFTER INSERT OR UPDATE OR DELETE ON rides_schema.ride_participants
    FOR EACH ROW EXECUTE FUNCTION rides_schema.bump_chat_revision();
-- Offers and responses always append history in the same transaction.
CREATE TRIGGER bump_chat_leadership_revision AFTER INSERT ON rides_schema.ride_role_history
    FOR EACH ROW EXECUTE FUNCTION rides_schema.bump_chat_revision();
