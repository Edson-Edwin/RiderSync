SELECT pg_advisory_xact_lock(88426301);
CREATE SCHEMA IF NOT EXISTS chat_schema;
 CREATE TABLE IF NOT EXISTS chat_schema.messages (
 id text PRIMARY KEY, ride_id text NOT NULL, sender_id text NOT NULL,
 content text NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 2048),
 created_at timestamptz NOT NULL, idempotency_key text,
 UNIQUE(sender_id, ride_id, idempotency_key));
 CREATE INDEX IF NOT EXISTS messages_room_time ON chat_schema.messages(ride_id,created_at DESC,id DESC);
 ALTER TABLE chat_schema.messages ADD COLUMN IF NOT EXISTS sequence bigserial;
 ALTER TABLE chat_schema.messages ADD COLUMN IF NOT EXISTS sender_name text NOT NULL DEFAULT '';
 ALTER TABLE chat_schema.messages ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}';
 ALTER TABLE chat_schema.messages ADD COLUMN IF NOT EXISTS pinned boolean NOT NULL DEFAULT false;
 CREATE TABLE IF NOT EXISTS chat_schema.reactions (
 message_id text NOT NULL REFERENCES chat_schema.messages(id) ON DELETE CASCADE,
 user_id text NOT NULL, emoji text NOT NULL, PRIMARY KEY(message_id,user_id));
 CREATE UNIQUE INDEX IF NOT EXISTS messages_sequence ON chat_schema.messages(sequence);
 CREATE INDEX IF NOT EXISTS messages_room_sequence ON chat_schema.messages(ride_id,sequence DESC);
 CREATE TABLE IF NOT EXISTS chat_schema.message_recipients (
 message_id text NOT NULL REFERENCES chat_schema.messages(id) ON DELETE CASCADE,
 user_id text NOT NULL, delivered_at timestamptz, read_at timestamptz,
 PRIMARY KEY(message_id,user_id));
 CREATE INDEX IF NOT EXISTS recipients_pending ON chat_schema.message_recipients(user_id,message_id) WHERE delivered_at IS NULL;
 CREATE INDEX IF NOT EXISTS recipients_unread ON chat_schema.message_recipients(user_id,message_id) WHERE read_at IS NULL;
 CREATE TABLE IF NOT EXISTS chat_schema.cleared_chats (
 ride_id text NOT NULL, user_id text NOT NULL, through_sequence bigint NOT NULL DEFAULT 0,
 PRIMARY KEY(ride_id,user_id));
 DO $$ BEGIN
 IF to_regprocedure('auth_schema.install_account_guard(regclass,text[])') IS NOT NULL THEN
  PERFORM auth_schema.install_account_guard('chat_schema.messages',ARRAY['sender_id']);
  PERFORM auth_schema.install_account_guard('chat_schema.reactions',ARRAY['user_id']);
  PERFORM auth_schema.install_account_guard('chat_schema.message_recipients',ARRAY['user_id']);
 END IF;
 END $$;
