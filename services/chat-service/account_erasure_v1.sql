CREATE OR REPLACE VIEW chat_schema.erasure_accounts_v1 AS
    SELECT CASE WHEN sender_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                THEN sender_id::uuid END AS user_id FROM chat_schema.messages;

CREATE OR REPLACE VIEW chat_schema.erasure_rooms_v1 AS
    SELECT DISTINCT ride_id AS room_id FROM chat_schema.messages
    WHERE ride_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

CREATE OR REPLACE FUNCTION chat_schema.erase_room_v1(room text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    DELETE FROM chat_schema.messages WHERE ride_id=room;
    DELETE FROM chat_schema.cleared_chats WHERE ride_id=room;
$$;

CREATE OR REPLACE FUNCTION chat_schema.erase_account_v1(account uuid, owned_rooms uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    room uuid;
BEGIN
    UPDATE chat_schema.messages SET metadata=metadata-'reply'-'reply_to'
        WHERE metadata->>'reply_to' IN (SELECT id FROM chat_schema.messages WHERE sender_id=account::text);
    UPDATE chat_schema.messages SET metadata=jsonb_set(metadata,'{mentions}',(metadata->'mentions')-account::text,false)
        WHERE jsonb_typeof(metadata->'mentions')='array' AND jsonb_exists(metadata->'mentions',account::text);
    UPDATE chat_schema.messages SET sender_id='deleted-account',sender_name='Deleted rider',content='[Message removed]',
        metadata='{}',idempotency_key=NULL,pinned=false WHERE sender_id=account::text;
    FOREACH room IN ARRAY owned_rooms LOOP
        PERFORM chat_schema.erase_room_v1(room::text);
    END LOOP;
    DELETE FROM chat_schema.reactions WHERE user_id=account::text;
    DELETE FROM chat_schema.message_recipients WHERE user_id=account::text;
    DELETE FROM chat_schema.cleared_chats WHERE user_id=account::text;
END;
$$;

REVOKE ALL ON FUNCTION chat_schema.erase_account_v1(uuid,uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION chat_schema.erase_room_v1(text) FROM PUBLIC;
