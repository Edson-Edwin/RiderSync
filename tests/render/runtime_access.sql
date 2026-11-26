-- Exercise real role/catalog grants and one cross-service message on the migrated schema.
BEGIN;
DO $$
DECLARE service text; nsp text;
BEGIN
    FOR service, nsp IN SELECT * FROM (VALUES ('auth','auth_schema'),('rides','rides_schema'),
            ('rentals','rental_schema'),('events','events_schema'),('chat','chat_schema')) AS roles(app,ns) LOOP
        IF has_schema_privilege('rs_'||service,nsp,'CREATE')
           OR has_database_privilege('rs_'||service,current_database(),'TEMP')
           OR has_database_privilege('rs_'||service,current_database(),'CONNECT')
           OR NOT has_database_privilege('rs_'||service||'_login',current_database(),'CONNECT')
           OR EXISTS (SELECT FROM pg_roles WHERE rolname='rs_'||service||'_login'
                      AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
           OR (SELECT count(*) FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member
               WHERE r.rolname='rs_'||service||'_login') <> 1
           OR NOT pg_has_role('rs_'||service||'_login','rs_'||service,'MEMBER') THEN
            RAISE EXCEPTION 'Unexpected privileges for %', service;
        END IF;
    END LOOP;
    IF has_column_privilege('rs_rides','auth_schema.users','hashed_password','SELECT')
       OR has_column_privilege('rs_auth','rides_schema.ride_location_snapshots','latitude','SELECT')
       OR has_column_privilege('rs_auth','chat_schema.messages','content','SELECT')
       OR has_column_privilege('rs_auth','chat_schema.messages','metadata','SELECT')
       OR has_column_privilege('rs_auth','chat_schema.messages','metadata','UPDATE')
       OR has_function_privilege('rs_auth','auth_schema.scrub_erased_chat_sender()','EXECUTE')
       OR has_column_privilege('rs_auth','rides_schema.club_incidents','description','SELECT')
       OR has_table_privilege('rs_auth','auth_schema.audit_log','DELETE')
       OR has_table_privilege('rs_events','chat_schema.messages','SELECT')
       OR has_table_privilege('rs_chat','events_schema.events','UPDATE')
       OR has_table_privilege('rs_rentals','rental_schema.flyway_schema_history','UPDATE')
       OR has_function_privilege('rs_rides','rides_schema.remove_club_account(uuid)','EXECUTE')
       OR NOT has_table_privilege('rs_rides','rides_schema.club_incident_access','INSERT')
       OR NOT has_column_privilege('rs_rides','auth_schema.users','email','SELECT')
       OR NOT has_column_privilege('rs_auth','chat_schema.messages','sender_id','SELECT') THEN
        RAISE EXCEPTION 'Service/data separation regressed';
    END IF;
END $$;
SELECT gen_random_uuid() AS recipient, gen_random_uuid() AS object \gset
SET LOCAL ROLE rs_auth;
DO $$
DECLARE retained uuid := gen_random_uuid(); expired uuid := gen_random_uuid(); recent uuid := gen_random_uuid();
BEGIN
    INSERT INTO auth_schema.audit_log(id, action, created_at) VALUES
        (retained,'CASE_OPENED',now()-interval '91 days'),
        (expired,'CASE_VIEWED',now()-interval '91 days'), (recent,'CASE_VIEWED',now());
    PERFORM auth_schema.purge_expired_case_views();
    IF EXISTS (SELECT FROM auth_schema.audit_log WHERE id=expired)
       OR (SELECT count(*) FROM auth_schema.audit_log WHERE id IN (retained,recent)) <> 2 THEN
        RAISE EXCEPTION 'Audit retention failed';
    END IF;
END $$;
INSERT INTO auth_schema.users(id,email,hashed_password,is_verified)
VALUES (:'recipient', :'recipient'||'@example.invalid', 'disabled-fixture', true);
SET LOCAL ROLE rs_rides;
SELECT rides_schema.enqueue_operational_notice(:'recipient', :'object','RIDE_CONFIRMED',NULL);
SET LOCAL ROLE rs_auth;
SELECT auth_schema.import_operational_notices();
SELECT count(*)=1 AS succeeded FROM auth_schema.operational_notices
WHERE recipient_id=:'recipient' AND object_id=:'object' AND kind='RIDE_CONFIRMED' \gset
\if :succeeded
\else
    DO $$ BEGIN RAISE EXCEPTION 'Cross-service notice was not ingested'; END $$;
\endif
-- Recover a prior deletion receipt while leaving the room owner's unrelated message intact.
SELECT gen_random_uuid() AS other, gen_random_uuid() AS room, gen_random_uuid() AS source, gen_random_uuid() AS reply \gset
INSERT INTO auth_schema.users(id,email,hashed_password,is_verified)
VALUES (:'other', :'other'||'@example.invalid', 'disabled-fixture', true);
INSERT INTO auth_schema.account_deletions(user_id,ride_cleanup_version) VALUES (:'recipient',0);
SET LOCAL ROLE rs_rides;
INSERT INTO rides_schema.rides(id,creator_id,title) VALUES (:'room',:'other','Erasure fixture');
SET LOCAL ROLE rs_chat;
INSERT INTO chat_schema.messages(id,ride_id,sender_id,content,created_at) VALUES
    (:'source',:'room',:'recipient','Synthetic source',now());
INSERT INTO chat_schema.messages(id,ride_id,sender_id,content,metadata,created_at) VALUES
    (:'reply',:'room',:'other','Retained reply',jsonb_build_object('reply_to',:'source'::text,
        'reply',jsonb_build_object('content','Synthetic source'),'mentions',jsonb_build_array(:'recipient'::text)),now());
SET LOCAL ROLE rs_auth;
SELECT set_config('ridersync.account_cleanup',:'recipient',true);
DO $$ BEGIN
    BEGIN
        UPDATE auth_schema.account_deletions SET ride_cleanup_version=1
        WHERE user_id=current_setting('ridersync.account_cleanup')::uuid;
        RAISE EXCEPTION 'Erasure accepted without transaction lock';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END $$;
SELECT pg_advisory_xact_lock(hashtextextended('account-deletion:'||:'recipient',0));
UPDATE auth_schema.account_deletions SET ride_cleanup_version=1 WHERE user_id=:'recipient';
SET LOCAL ROLE rs_chat;
SELECT (SELECT sender_id='deleted-account' AND content='[Message removed]' AND metadata='{}'
        FROM chat_schema.messages WHERE id=:'source')
   AND (SELECT content='Retained reply' AND metadata='{"mentions":[]}'::jsonb
        FROM chat_schema.messages WHERE id=:'reply') AS scrubbed \gset
\if :scrubbed
\else
    DO $$ BEGIN RAISE EXCEPTION 'Legacy erasure failed to remove quoted private content'; END $$;
\endif
ROLLBACK;
