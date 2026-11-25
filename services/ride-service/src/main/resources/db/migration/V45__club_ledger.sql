CREATE TABLE rides_schema.club_renewals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    club_id uuid NOT NULL REFERENCES rides_schema.clubs ON DELETE CASCADE,
    member_id uuid,
    due_date date NOT NULL,
    amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 10000000000),
    confirmed_by uuid,
    confirmed_at timestamptz,
    UNIQUE (club_id,member_id,due_date),
    FOREIGN KEY (club_id,member_id) REFERENCES rides_schema.club_members ON DELETE SET NULL (member_id),
    FOREIGN KEY (club_id,confirmed_by) REFERENCES rides_schema.club_members ON DELETE SET NULL (confirmed_by)
);
CREATE TABLE rides_schema.club_expenses (
    id uuid PRIMARY KEY,
    club_id uuid NOT NULL REFERENCES rides_schema.clubs ON DELETE CASCADE,
    ride_id uuid NOT NULL REFERENCES rides_schema.rides ON DELETE CASCADE,
    created_by uuid,
    label text NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
    amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 10000000000),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    closed_at timestamptz,
    UNIQUE (club_id,id),
    FOREIGN KEY (club_id,created_by) REFERENCES rides_schema.club_members ON DELETE SET NULL (created_by)
);
CREATE INDEX club_expense_trips ON rides_schema.club_expenses(club_id,ride_id);
CREATE TABLE rides_schema.club_expense_shares (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    expense_id uuid NOT NULL,
    club_id uuid NOT NULL,
    member_id uuid,
    final_minor bigint CHECK (final_minor > 0),
    UNIQUE (expense_id,member_id),
    FOREIGN KEY (club_id,expense_id) REFERENCES rides_schema.club_expenses(club_id,id) ON DELETE CASCADE,
    FOREIGN KEY (club_id,member_id) REFERENCES rides_schema.club_members ON DELETE SET NULL (member_id)
);

-- A member who leaves gives up open consents. Closed shares keep their original allocation.
CREATE FUNCTION rides_schema.withdraw_open_club_shares() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM rides_schema.club_expense_shares
      WHERE club_id=OLD.club_id AND member_id=OLD.user_id AND final_minor IS NULL;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER withdraw_open_club_shares BEFORE DELETE ON rides_schema.club_members
  FOR EACH ROW EXECUTE FUNCTION rides_schema.withdraw_open_club_shares();
CREATE TRIGGER revoke_open_club_shares BEFORE UPDATE OF status ON rides_schema.club_members
  FOR EACH ROW WHEN (OLD.status='ACCEPTED' AND NEW.status<>'ACCEPTED')
  EXECUTE FUNCTION rides_schema.withdraw_open_club_shares();

CREATE VIEW rides_schema.club_ledger_trip_members AS
SELECT link.club_id,r.id AS ride_id,m.user_id
FROM rides_schema.club_departure_rides link JOIN rides_schema.rides r ON r.id=link.ride_id
JOIN rides_schema.club_members m ON m.club_id=link.club_id AND m.status='ACCEPTED'
WHERE (r.creator_id=m.user_id OR EXISTS (SELECT 1 FROM rides_schema.ride_participants p
       WHERE p.ride_id=r.id AND p.user_id=m.user_id AND p.status='ACCEPTED'))
AND NOT EXISTS (SELECT 1 FROM rides_schema.ride_moderation_removals removed
                 WHERE removed.ride_id=r.id AND removed.user_id=m.user_id);

CREATE FUNCTION rides_schema.withdraw_departed_trip_shares() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM rides_schema.club_expense_shares s USING rides_schema.club_expenses e
      WHERE s.expense_id=e.id AND e.ride_id=OLD.ride_id AND s.member_id=OLD.user_id AND s.final_minor IS NULL;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER withdraw_departed_trip_shares BEFORE DELETE ON rides_schema.ride_participants
    FOR EACH ROW EXECUTE FUNCTION rides_schema.withdraw_departed_trip_shares();
CREATE TRIGGER revoke_departed_trip_shares BEFORE UPDATE OF status ON rides_schema.ride_participants
    FOR EACH ROW WHEN (OLD.status='ACCEPTED' AND NEW.status<>'ACCEPTED')
    EXECUTE FUNCTION rides_schema.withdraw_departed_trip_shares();
