-- The supported shared-PostgreSQL deployment deletes an account atomically.
-- Keep a receipt without contact details so retries cannot send another notice.
CREATE TABLE auth_schema.account_deletions (
 user_id uuid PRIMARY KEY, completed_at timestamptz NOT NULL DEFAULT now(),
 policy varchar(80) NOT NULL DEFAULT 'cancel-unstarted-retain-history-v1'
);

-- Fence in-flight writes against account deletion. FOR KEY SHARE makes deletion
-- wait for an earlier writer, or makes a later writer see the missing account.
CREATE FUNCTION auth_schema.require_existing_account() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE identity text; account_id uuid; locked_id uuid; ids uuid[] := '{}'; column_name text;
BEGIN
 FOREACH column_name IN ARRAY TG_ARGV LOOP
  identity := to_jsonb(NEW)->>column_name;
  -- Only the deletion coordinator may archive a legacy orphan's unchanged
  -- identity. The transaction-local setting cannot authorize a new insert.
  IF TG_OP='UPDATE' AND identity IS NOT DISTINCT FROM (to_jsonb(OLD)->>column_name)
     AND current_setting('ridersync.account_cleanup',true)=identity THEN CONTINUE; END IF;
  IF TG_OP = 'UPDATE' AND identity IS NOT DISTINCT FROM (to_jsonb(OLD)->>column_name)
     AND TG_TABLE_NAME NOT IN ('agencies','rental_listings','rental_owners','events') THEN CONTINUE; END IF;
  IF TG_OP='UPDATE' AND TG_TABLE_SCHEMA='chat_schema' AND TG_TABLE_NAME='messages'
     AND column_name='sender_id' AND identity='deleted-account' THEN CONTINUE; END IF;
  IF identity IS NOT NULL THEN ids := array_append(ids, identity::uuid); END IF;
 END LOOP;
 -- A reservation also needs a living bike owner, even if the listing was read
 -- before deletion changed its status to INACTIVE.
 IF TG_TABLE_SCHEMA='rental_schema' AND TG_TABLE_NAME='bookings' AND TG_OP='INSERT' THEN
  EXECUTE 'SELECT owner_user_id FROM rental_schema.rental_listings WHERE id=$1' INTO account_id USING NEW.listing_id;
  IF account_id IS NOT NULL THEN ids := array_append(ids, account_id); END IF;
 END IF;
 FOR account_id IN SELECT DISTINCT id FROM unnest(ids) id ORDER BY id LOOP
  SELECT id INTO locked_id FROM auth_schema.users WHERE id=account_id FOR KEY SHARE;
  IF locked_id IS NULL THEN RAISE EXCEPTION 'Account no longer exists' USING ERRCODE='23503'; END IF;
 END LOOP;
 IF TG_TABLE_SCHEMA='chat_schema' AND TG_TABLE_NAME='messages' AND TG_OP='INSERT'
    AND to_regclass('rides_schema.rides') IS NOT NULL THEN
  EXECUTE 'SELECT id FROM rides_schema.rides WHERE id=$1 FOR KEY SHARE' INTO locked_id USING NEW.ride_id::uuid;
  IF locked_id IS NULL THEN RAISE EXCEPTION 'Ride no longer exists' USING ERRCODE='23503'; END IF;
 END IF;
 RETURN NEW;
END;
$$;

-- Services call this again from their migrations/startup, so installation order
-- does not leave newly-created schemas without their account-write fences.
CREATE FUNCTION auth_schema.install_account_guard(target regclass, columns text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE arguments text;
BEGIN
 IF target IS NULL THEN RETURN; END IF;
 SELECT string_agg(quote_literal(c),',') INTO arguments FROM unnest(columns) c;
 EXECUTE format('DROP TRIGGER IF EXISTS existing_account ON %s',target);
 EXECUTE format('CREATE TRIGGER existing_account BEFORE INSERT OR UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION auth_schema.require_existing_account(%s)',target,arguments);
END;
$$;
SELECT auth_schema.install_account_guard(to_regclass('rental_schema.agencies'),ARRAY['owner_user_id']);
SELECT auth_schema.install_account_guard(to_regclass('rental_schema.rental_listings'),ARRAY['owner_user_id']);
SELECT auth_schema.install_account_guard(to_regclass('rental_schema.rental_owners'),ARRAY['user_id']);
SELECT auth_schema.install_account_guard(to_regclass('rental_schema.bookings'),ARRAY['renter_user_id']);
SELECT auth_schema.install_account_guard(to_regclass('events_schema.events'),ARRAY['creator_id']);
SELECT auth_schema.install_account_guard(to_regclass('events_schema.event_attendees'),ARRAY['user_id']);
SELECT auth_schema.install_account_guard(to_regclass('events_schema.event_bookmarks'),ARRAY['user_id']);
SELECT auth_schema.install_account_guard(to_regclass('events_schema.event_tickets'),ARRAY['user_id']);
SELECT auth_schema.install_account_guard(to_regclass('chat_schema.messages'),ARRAY['sender_id']);
SELECT auth_schema.install_account_guard(to_regclass('chat_schema.reactions'),ARRAY['user_id']);
SELECT auth_schema.install_account_guard(to_regclass('chat_schema.message_recipients'),ARRAY['user_id']);
