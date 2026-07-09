-- psql -X -v ON_ERROR_STOP=1 -f scripts/testing/operational-notice-sources.sql
-- Use an empty test database. All objects, including the fixtures, roll back.
BEGIN;
SET LOCAL TIME ZONE 'Asia/Kolkata';
\ir ../../services/ride-service/src/main/resources/db/migration/V1__init_rides_schema.sql
\ir ../../services/ride-service/src/main/resources/db/migration/V4__add_image_and_schedule.sql
\ir ../../services/ride-service/src/main/resources/db/migration/V7__durable_ride_outbox.sql
\ir ../../services/ride-service/src/main/resources/db/migration/V12__record_immediate_departures.sql
\ir ../../services/ride-service/src/main/resources/db/migration/V16__briefings_and_admission.sql
\ir ../../services/ride-service/src/main/resources/db/migration/V21__versioned_ride_updates.sql

-- Geographic event/listing columns are not required by the three source triggers.
CREATE SCHEMA events_schema;
CREATE TABLE events_schema.events(id uuid PRIMARY KEY,status text,start_at timestamptz,end_at timestamptz,venue_changed_at timestamptz);
CREATE TABLE events_schema.event_attendees(event_id uuid,user_id uuid,status text,PRIMARY KEY(event_id,user_id));
CREATE SCHEMA rental_schema;
CREATE TABLE rental_schema.rental_listings(id uuid PRIMARY KEY,owner_user_id uuid NOT NULL);
CREATE TABLE rental_schema.bookings(id uuid PRIMARY KEY,listing_id uuid,renter_user_id uuid,rental_period tstzrange,status text);

-- Existing future commitments seed only reminders. Include a legacy ride owner
-- with no participant row and leave the event waitlisted rider out of the backfill.
INSERT INTO rides_schema.rides(id,creator_id,title,scheduled_at) VALUES
    (uuid '00000000-0000-4000-8000-000000000001',uuid '00000000-0000-4000-8000-000000000011','Private route',timestamptz '2099-07-08 08:30+05:30');
INSERT INTO events_schema.events VALUES
    (uuid '00000000-0000-4000-8000-000000000002','PUBLISHED',timestamptz '2099-07-08 08:30+05:30',NULL,NULL);
INSERT INTO events_schema.event_attendees SELECT id,uuid '00000000-0000-4000-8000-000000000012','GOING' FROM events_schema.events;
INSERT INTO events_schema.event_attendees SELECT id,uuid '00000000-0000-4000-8000-000000000013','WAITLISTED' FROM events_schema.events;
INSERT INTO rental_schema.rental_listings VALUES(uuid '00000000-0000-4000-8000-000000000004',uuid '00000000-0000-4000-8000-000000000011');
INSERT INTO rental_schema.bookings SELECT uuid '00000000-0000-4000-8000-000000000003',id,uuid '00000000-0000-4000-8000-000000000012',
    tstzrange(timestamptz '2099-07-08 08:30+05:30',timestamptz '2099-07-08 18:30+05:30'),'CONFIRMED' FROM rental_schema.rental_listings;

\ir ../../services/ride-service/src/main/resources/db/migration/V27__operational_notices.sql
SET LOCAL search_path=events_schema,public;
\ir ../../services/event-service/migrations/010_operational_notices.up.sql
SET LOCAL search_path=public;
\ir ../../services/rental-service/src/main/resources/db/migration/V15__operational_notices.sql
CREATE TEMP VIEW notices AS
    SELECT id,payload::jsonb AS body FROM rides_schema.operational_outbox UNION ALL
    SELECT id,payload FROM events_schema.operational_outbox UNION ALL
    SELECT id,payload FROM rental_schema.operational_outbox;
DO $$ DECLARE
    wheel uuid := '00000000-0000-4000-8000-000000000001';
    rider uuid := '00000000-0000-4000-8000-000000000012';
    waiting uuid := '00000000-0000-4000-8000-000000000013';
BEGIN
    IF (SELECT count(*) FROM notices)<>4 OR EXISTS (SELECT 1 FROM notices WHERE body->>'kind'<>'REMINDER_SEED'
        OR (body->>'scheduled_at')::timestamptz<>timestamptz '2099-07-08 03:00Z') THEN RAISE EXCEPTION 'incorrect future-only seeds'; END IF;
    INSERT INTO rides_schema.ride_participants(ride_id,user_id,status) VALUES(wheel,rider,'INVITED');
    UPDATE rides_schema.ride_participants SET status='WAITLISTED' WHERE user_id=rider;
    UPDATE rides_schema.ride_participants SET status='ACCEPTED' WHERE user_id=rider;
    INSERT INTO rides_schema.ride_plan_updates VALUES(wheel,1,'PLAN_CHANGED',NULL,'[{}]',now(),NULL);
    UPDATE rides_schema.rides SET status='CANCELLED' WHERE id=wheel;
    IF (SELECT count(*) FROM notices WHERE body->>'kind'='RIDE_INVITED' AND body->>'recipient_id'=rider::text)<>1
        OR (SELECT count(*) FROM notices WHERE body->>'kind'='RIDE_PROMOTED')<>1
        OR (SELECT count(*) FROM notices WHERE body->>'kind'='RIDE_CHANGED')<>2
        OR (SELECT count(*) FROM notices WHERE body->>'kind'='RIDE_CANCELLED')<>2 THEN RAISE EXCEPTION 'ride targeting'; END IF;
    UPDATE events_schema.events SET venue_changed_at=now();
    IF (SELECT count(*) FROM notices WHERE body->>'kind'='EVENT_CHANGED' AND body->>'scheduled_at' IS NULL AND body->>'recipient_id'=waiting::text)<>1
        OR (SELECT count(*) FROM notices WHERE body->>'kind'='EVENT_CHANGED' AND body->>'scheduled_at' IS NOT NULL)<>1 THEN RAISE EXCEPTION 'waitlist got reminder or lost move'; END IF;
    UPDATE events_schema.event_attendees SET status='GOING' WHERE user_id=waiting;
    UPDATE events_schema.events SET status='CANCELLED';
    UPDATE events_schema.events SET status='DELETED';
    IF (SELECT count(*) FROM notices WHERE body->>'kind'='EVENT_PROMOTED')<>1 OR
        (SELECT count(*) FROM notices WHERE body->>'kind'='EVENT_CANCELLED')<>2 THEN RAISE EXCEPTION 'event promotion/cancellation'; END IF;
    UPDATE rental_schema.bookings SET status='CANCELLED';
    UPDATE rental_schema.bookings SET status='CANCELLED';
    IF (SELECT count(*) FROM notices WHERE body->>'kind'='BOOKING_CANCELLED')<>2 THEN RAISE EXCEPTION 'booking duplicated or lost'; END IF;
    IF EXISTS (SELECT 1 FROM notices WHERE body->>'notice_id' IS DISTINCT FROM id::text OR
        body - ARRAY['notice_id','recipient_id','kind','object_type','object_id','occurred_at','scheduled_at'] <> '{}'::jsonb)
        THEN RAISE EXCEPTION 'wrong identity or private source details included'; END IF;
END $$;
SAVEPOINT rental_transition;
UPDATE rental_schema.bookings SET status='ACTIVE';
ROLLBACK TO SAVEPOINT rental_transition;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM notices WHERE body->>'kind'='BOOKING_ACTIVE') THEN RAISE EXCEPTION 'rolled-back change generated a notice'; END IF;
END $$;

-- Exercise the same shared-database import used on the four-service deployment.
\ir ../../services/auth-service/src/main/resources/db/migration/V1__init_auth_schema.sql
\ir ../../services/auth-service/src/main/resources/db/migration/V13__operational_notices.sql
\ir ../../services/auth-service/src/main/resources/db/migration/V14__notification_ingest_rejections.sql
INSERT INTO auth_schema.users(id,email,hashed_password)
    SELECT DISTINCT (body->>'recipient_id')::uuid, (body->>'recipient_id')||'@example.invalid','fixture' FROM notices;
DO $$
DECLARE expected_count integer; processed integer;
BEGIN
    SELECT count(*) INTO expected_count FROM notices WHERE body->>'kind'<>'REMINDER_SEED';
    LOOP
        processed := auth_schema.import_operational_notices();
        EXIT WHEN processed=0;
    END LOOP;
    IF (SELECT count(*) FROM auth_schema.operational_notices)<>expected_count
       OR EXISTS(SELECT FROM auth_schema.notification_ingest_rejections) THEN
        RAISE EXCEPTION 'Source transitions did not reach the intended inboxes';
    END IF;
    IF EXISTS(SELECT FROM auth_schema.operational_notices WHERE email_status<>'IN_APP_ONLY') THEN
        RAISE EXCEPTION 'Email was queued before opt-in';
    END IF;
END $$;
ROLLBACK;
