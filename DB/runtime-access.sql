-- Run as the deployment owner after schema migrations, on the dedicated RiderSync database.
-- Group roles never log in. Runtime logins inherit exactly one group. No app owns a table.
\set ON_ERROR_STOP on
BEGIN;
-- Roles are cluster-wide. Grant CONNECT to each environment's login, never to the shared role group.
SELECT format('REVOKE CONNECT, TEMPORARY ON DATABASE %I FROM PUBLIC', current_database()) \gexec
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
DO $$
DECLARE entry record;
BEGIN
    FOR entry IN SELECT * FROM (VALUES
        ('rs_auth','auth_schema'), ('rs_rides','rides_schema'), ('rs_rentals','rental_schema'),
        ('rs_events','events_schema'), ('rs_chat','chat_schema')
    ) AS endpoints(group_name, namespace) LOOP
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname=entry.group_name) THEN
            EXECUTE format('CREATE ROLE %I NOLOGIN', entry.group_name);
        END IF;
        IF EXISTS (SELECT FROM pg_roles WHERE rolname=entry.group_name
                   AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls OR rolcanlogin))
           OR EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member
                      WHERE r.rolname=entry.group_name) THEN
            RAISE EXCEPTION 'Unsafe runtime group %', entry.group_name;
        END IF;
        EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC', entry.namespace);
        EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', entry.namespace, entry.group_name);
        EXECUTE format('REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA %I FROM PUBLIC', entry.namespace);
        EXECUTE format('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA %I TO %I', entry.namespace, entry.group_name);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO %I', entry.namespace, entry.group_name);
        EXECUTE format('GRANT USAGE ON ALL SEQUENCES IN SCHEMA %I TO %I', entry.namespace, entry.group_name);
    END LOOP;
END $$;

REVOKE ALL ON auth_schema.flyway_schema_history FROM rs_auth;
REVOKE ALL ON rides_schema.flyway_schema_history FROM rs_rides;
REVOKE ALL ON rental_schema.flyway_schema_history FROM rs_rentals;
REVOKE ALL ON events_schema.event_schema_migrations FROM rs_events;
REVOKE ALL ON FUNCTION auth_schema.install_account_guard(regclass,text[]) FROM rs_auth;
REVOKE UPDATE, DELETE ON auth_schema.audit_log FROM rs_auth;
-- V21 grants the migration-owned retention function only its fixed CASE_VIEWED expiry operation.
GRANT EXECUTE ON FUNCTION auth_schema.purge_expired_case_views() TO rs_auth;

-- Fixed, migration-owned trigger bodies execute their cross-schema checks under the
-- deployment owner's authority. Their caller cannot attach triggers or change code.
-- Put pg_temp last so a session cannot shadow an unqualified table in a trigger.
DO $$
DECLARE proc record;
BEGIN
    FOR proc IN SELECT p.oid::regprocedure AS signature, n.nspname
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname IN ('auth_schema','rides_schema','rental_schema','events_schema','chat_schema')
        AND p.prorettype='trigger'::regtype LOOP
        EXECUTE format('ALTER FUNCTION %s SET search_path=pg_catalog,%I,public,pg_temp',proc.signature,proc.nspname);
        EXECUTE format('ALTER FUNCTION %s SECURITY DEFINER',proc.signature);
        EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM rs_auth, rs_rides, rs_rentals, rs_events, rs_chat',proc.signature);
    END LOOP;
END $$;
-- Erasure and inbox import expose bounded operations with fixed table names.
ALTER FUNCTION rides_schema.club_ownership_blocks_deletion(uuid) SET search_path=pg_catalog,rides_schema,public,pg_temp;
ALTER FUNCTION rides_schema.club_ownership_blocks_deletion(uuid) SECURITY DEFINER;
ALTER FUNCTION rides_schema.remove_club_account(uuid) SET search_path=pg_catalog,rides_schema,public,pg_temp;
ALTER FUNCTION rides_schema.remove_club_account(uuid) SECURITY DEFINER;
REVOKE EXECUTE ON FUNCTION rides_schema.remove_club_account(uuid), rides_schema.club_ownership_blocks_deletion(uuid) FROM rs_rides;
ALTER FUNCTION auth_schema.import_operational_notices() SET search_path=pg_catalog,auth_schema,public,pg_temp;
ALTER FUNCTION auth_schema.import_operational_notices() SECURITY DEFINER;

GRANT USAGE ON SCHEMA auth_schema TO rs_rides;
GRANT SELECT (id,full_name,email,is_active,is_verified) ON auth_schema.users TO rs_rides;

-- Account deletion, orphan repair and support-case reference validation.
-- Read grants on private tables intentionally name only columns those callers use.
GRANT USAGE ON SCHEMA rides_schema,rental_schema,events_schema,chat_schema TO rs_auth;
GRANT EXECUTE ON FUNCTION rides_schema.remove_club_account(uuid), rides_schema.club_ownership_blocks_deletion(uuid) TO rs_auth;
GRANT SELECT (id,creator_id), UPDATE (id), DELETE ON rides_schema.rides TO rs_auth;
GRANT SELECT (ride_id,user_id,status,invited_by), UPDATE (invited_by), DELETE ON rides_schema.ride_participants TO rs_auth;
GRANT SELECT (user_id), DELETE ON rides_schema.ride_location_snapshots, rides_schema.rider_statuses,
    rides_schema.ride_arrivals, rides_schema.ride_moderation_removals, rides_schema.ride_location_grants,
    rides_schema.ride_bike_choices, rides_schema.ride_push_devices, rides_schema.ride_plan_receipts,
    rides_schema.event_trip_plans TO rs_auth;
GRANT SELECT (actor_id), UPDATE (actor_id) ON rides_schema.ride_plan_updates TO rs_auth;
GRANT SELECT (owner_id), DELETE ON rides_schema.ride_drafts TO rs_auth;
GRANT SELECT (owner_id) ON rides_schema.clubs TO rs_auth;
GRANT SELECT (user_id) ON rides_schema.club_members TO rs_auth;
GRANT SELECT (created_by), UPDATE (created_by) ON rides_schema.club_ride_series TO rs_auth;
GRANT SELECT (source_id), DELETE ON rides_schema.family_share_sessions TO rs_auth;
GRANT SELECT (viewer_id), DELETE ON rides_schema.family_share_viewers TO rs_auth;
GRANT SELECT (ride_id,user_id) ON rides_schema.ride_recap_voters TO rs_auth;
GRANT SELECT (ride_id), DELETE ON rides_schema.ride_recaps TO rs_auth;
GRANT SELECT (user_id), UPDATE (user_id,membership_active,last_observed_at) ON rides_schema.roll_call_members TO rs_auth;
GRANT SELECT (user_id,actor_id), UPDATE (user_id,note,actor_id) ON rides_schema.roll_call_history TO rs_auth;
GRANT SELECT (user_id,actor_id), UPDATE (user_id,actor_id), DELETE ON rides_schema.ride_role_history TO rs_auth;
GRANT SELECT (subject_id), UPDATE (subject_id) ON rides_schema.club_incidents TO rs_auth;
GRANT SELECT (actor_id,target_id), UPDATE (actor_id,actor_name,target_id,target_name) ON rides_schema.club_role_audit TO rs_auth;
GRANT SELECT (rider_id,assignee_id), UPDATE (assignee_id), DELETE ON rides_schema.departure_follow_ups TO rs_auth;
GRANT SELECT (leader_approval,organizer_approval,revision), UPDATE (leader_approval,organizer_approval,revision) ON rides_schema.event_ride_groups TO rs_auth;

GRANT SELECT (id,renter_user_id,listing_id,status), UPDATE (status,updated_at,renter_name,agency_name,
    pickup_address,pickup_contact,pickup_instructions,rental_terms,included_mileage,fuel_policy,pickup_hours)
    ON rental_schema.bookings TO rs_auth;
GRANT SELECT (id,owner_user_id,status), UPDATE (status,description,primary_image_url,updated_at,pickup_address,
    pickup_contact,pickup_instructions,rental_terms,included_mileage,fuel_policy,pickup_hours)
    ON rental_schema.rental_listings TO rs_auth;
GRANT SELECT (owner_user_id,deleted_at), UPDATE (name,contact_info,address,location,license_number,license_validity,
    licensing_authority,verification_status,verification_note,deleted_at,updated_at) ON rental_schema.agencies TO rs_auth;
GRANT SELECT (assigned_reviewer), UPDATE (assigned_reviewer) ON rental_schema.handover_disputes TO rs_auth;
GRANT SELECT (uploader_id,first_revision), DELETE ON rental_schema.handover_photos TO rs_auth;
GRANT SELECT (owner_user_id), DELETE ON rental_schema.fleet_pickup_schedules,rental_schema.fleet_blocks,rental_schema.fleet_block_history TO rs_auth;
GRANT SELECT (listing_id), DELETE ON rental_schema.rental_listing_photos TO rs_auth;
GRANT SELECT (user_id), DELETE ON rental_schema.rental_owners TO rs_auth;
GRANT INSERT (id,aggregate_type,aggregate_id,event_type,payload) ON rental_schema.outbox_events TO rs_auth;

GRANT SELECT (id,creator_id,status,is_paid,start_at,capacity,attendee_count,version),
    UPDATE (status,visibility,title,description,cover_image_url,version,attendee_count,updated_at) ON events_schema.events TO rs_auth;
GRANT SELECT (event_id,user_id,status,created_at,admitted_by), UPDATE (admitted_by,status,updated_at), DELETE ON events_schema.event_attendees TO rs_auth;
GRANT SELECT (user_id,event_id), DELETE ON events_schema.event_staff TO rs_auth;
GRANT SELECT (user_id), DELETE ON events_schema.event_bookmarks TO rs_auth;
GRANT SELECT (user_id,event_id,price_paid,status), DELETE ON events_schema.event_tickets TO rs_auth;
GRANT INSERT (aggregate_type,aggregate_id,event_type,payload) ON events_schema.event_outbox TO rs_auth;

-- Retire the old direct metadata grants when upgrading a previously provisioned role.
REVOKE SELECT (metadata), UPDATE (sender_id,sender_name,content,metadata,idempotency_key,pinned)
    ON chat_schema.messages FROM rs_auth;
GRANT SELECT (id,ride_id,sender_id,sequence), DELETE ON chat_schema.messages TO rs_auth;
GRANT SELECT (user_id), DELETE ON chat_schema.reactions,chat_schema.message_recipients TO rs_auth;
GRANT SELECT (user_id,ride_id,through_sequence), DELETE ON chat_schema.cleared_chats TO rs_auth;
COMMIT;
