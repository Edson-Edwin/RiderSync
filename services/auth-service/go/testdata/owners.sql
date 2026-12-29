-- Minimal test tables for the deployed PostgreSQL erasure functions.
CREATE SCHEMA rides_schema;
CREATE TABLE rides_schema.rides (
 id uuid PRIMARY KEY,
 creator_id uuid CONSTRAINT creator_account REFERENCES auth_schema.users(id) ON DELETE CASCADE);
CREATE TABLE rides_schema.ride_participants (
 ride_id uuid REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
 user_id uuid CONSTRAINT participant_account REFERENCES auth_schema.users(id) ON DELETE CASCADE,
 status text);
CREATE TABLE rides_schema.ride_location_snapshots (
 user_id uuid CONSTRAINT snapshot_account REFERENCES auth_schema.users(id) ON DELETE CASCADE);
CREATE TABLE rides_schema.rider_statuses (
 user_id uuid CONSTRAINT rider_status_account REFERENCES auth_schema.users(id) ON DELETE CASCADE);
CREATE SCHEMA IF NOT EXISTS rental_schema;
CREATE TABLE rental_schema.agencies(id uuid PRIMARY KEY,owner_user_id uuid,name text,contact_info text,address text,location text,license_validity date,license_number text,licensing_authority text,verification_status text,verification_note text,deleted_at timestamptz,updated_at timestamptz);
CREATE TABLE rental_schema.rental_listings(id uuid PRIMARY KEY,owner_user_id uuid,status text,description text,primary_image_url text,updated_at timestamptz,pickup_address text,pickup_contact text,pickup_instructions text,rental_terms text);
CREATE TABLE rental_schema.bookings(id uuid PRIMARY KEY,listing_id uuid REFERENCES rental_schema.rental_listings(id),renter_user_id uuid,status text,total_amount numeric,updated_at timestamptz,renter_name text,agency_name text,pickup_address text,pickup_contact text,pickup_instructions text,rental_terms text);
CREATE TABLE rental_schema.booking_status_history(id bigint PRIMARY KEY);
CREATE TABLE rental_schema.rental_listing_photos(id uuid,listing_id uuid);
CREATE TABLE rental_schema.rental_owners(user_id uuid,business_name text);
CREATE TABLE rental_schema.outbox_events(id uuid,aggregate_type text,aggregate_id text,event_type text,payload text);
CREATE SCHEMA IF NOT EXISTS events_schema;
CREATE TABLE events_schema.events(id uuid PRIMARY KEY,creator_id uuid,status text,visibility text,title text,description text,cover_image_url text,capacity int,attendee_count int,version bigint DEFAULT 1,is_paid boolean DEFAULT false,updated_at timestamptz);
CREATE TABLE events_schema.event_attendees(event_id uuid,user_id uuid,status text,created_at timestamptz DEFAULT now(),updated_at timestamptz,PRIMARY KEY(event_id,user_id));
CREATE TABLE events_schema.event_bookmarks(event_id uuid,user_id uuid);
CREATE TABLE events_schema.event_tickets(event_id uuid,user_id uuid,price_paid numeric,status text);
CREATE TABLE events_schema.event_outbox(aggregate_type text,aggregate_id uuid,event_type text,payload jsonb);
CREATE SCHEMA IF NOT EXISTS chat_schema;
CREATE TABLE chat_schema.messages(id text PRIMARY KEY,ride_id text,sender_id text,sender_name text,content text,metadata jsonb DEFAULT '{}',idempotency_key text,pinned boolean DEFAULT false);
CREATE TABLE chat_schema.message_recipients(message_id text,user_id text);
CREATE TABLE chat_schema.reactions(message_id text,user_id text);
CREATE TABLE chat_schema.cleared_chats(ride_id text,user_id text);
SELECT auth_schema.install_account_guard('rental_schema.rental_listings',ARRAY['owner_user_id']);
SELECT auth_schema.install_account_guard('rental_schema.bookings',ARRAY['renter_user_id']);
SELECT auth_schema.install_account_guard('events_schema.events',ARRAY['creator_id']);
SELECT auth_schema.install_account_guard('chat_schema.messages',ARRAY['sender_id']);
