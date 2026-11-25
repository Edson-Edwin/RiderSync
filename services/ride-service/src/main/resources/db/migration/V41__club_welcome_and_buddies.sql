CREATE TABLE rides_schema.club_welcome_cards (
    club_id uuid PRIMARY KEY REFERENCES rides_schema.clubs ON DELETE CASCADE,
    landmark varchar(400) NOT NULL, signals varchar(400) NOT NULL, pace varchar(400) NOT NULL,
    overtaking varchar(400) NOT NULL, separation varchar(400) NOT NULL
);
CREATE TABLE rides_schema.club_ride_buddies (
    club_id uuid NOT NULL REFERENCES rides_schema.clubs ON DELETE CASCADE,
    ride_id uuid NOT NULL REFERENCES rides_schema.rides ON DELETE CASCADE,
    rider_id uuid NOT NULL, buddy_id uuid,
    PRIMARY KEY (club_id,ride_id,rider_id),
    UNIQUE (club_id,ride_id,buddy_id),
    CHECK (rider_id <> buddy_id),
    FOREIGN KEY (club_id,rider_id) REFERENCES rides_schema.club_members ON DELETE CASCADE,
    FOREIGN KEY (club_id,buddy_id) REFERENCES rides_schema.club_members ON DELETE SET NULL (buddy_id)
);
CREATE FUNCTION rides_schema.end_club_buddy_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status='ACCEPTED' AND (TG_OP='DELETE' OR NEW.status <> 'ACCEPTED') THEN
        IF TG_TABLE_NAME='club_members' THEN
            DELETE FROM rides_schema.club_ride_buddies WHERE club_id=OLD.club_id AND rider_id=OLD.user_id;
            UPDATE rides_schema.club_ride_buddies SET buddy_id=NULL WHERE club_id=OLD.club_id AND buddy_id=OLD.user_id;
        ELSE
            DELETE FROM rides_schema.club_ride_buddies WHERE ride_id=OLD.ride_id AND rider_id=OLD.user_id;
            UPDATE rides_schema.club_ride_buddies SET buddy_id=NULL WHERE ride_id=OLD.ride_id AND buddy_id=OLD.user_id;
        END IF;
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER clear_club_buddy_membership AFTER UPDATE OF status OR DELETE ON rides_schema.club_members
    FOR EACH ROW EXECUTE FUNCTION rides_schema.end_club_buddy_membership();
CREATE TRIGGER clear_ride_buddy_membership AFTER UPDATE OF status OR DELETE ON rides_schema.ride_participants
    FOR EACH ROW EXECUTE FUNCTION rides_schema.end_club_buddy_membership();
