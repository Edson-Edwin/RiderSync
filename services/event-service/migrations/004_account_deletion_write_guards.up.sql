DO $$ BEGIN
 IF to_regprocedure('auth_schema.install_account_guard(regclass,text[])') IS NOT NULL THEN
  PERFORM auth_schema.install_account_guard('events'::regclass,ARRAY['creator_id']);
  PERFORM auth_schema.install_account_guard('event_attendees'::regclass,ARRAY['user_id']);
  PERFORM auth_schema.install_account_guard('event_bookmarks'::regclass,ARRAY['user_id']);
  PERFORM auth_schema.install_account_guard('event_tickets'::regclass,ARRAY['user_id']);
 END IF;
END $$;
