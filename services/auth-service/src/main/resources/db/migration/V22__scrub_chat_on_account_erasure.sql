-- Chat metadata includes quoted text and meeting coordinates. Only the receipt
-- trigger reads it, within the established account-erasure transaction.
CREATE FUNCTION auth_schema.scrub_erased_chat_sender() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    sender text := NEW.user_id::text;
    lock_key bigint := hashtextextended('account-deletion:' || sender, 0);
BEGIN
    IF to_regclass('chat_schema.messages') IS NULL THEN RETURN NEW; END IF;
    IF NOT EXISTS (SELECT FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory'
        AND granted AND mode='ExclusiveLock' AND objsubid=1
        AND classid=((lock_key >> 32) & 4294967295)::oid AND objid=(lock_key & 4294967295)::oid) THEN
        RAISE EXCEPTION 'Account erasure lock required' USING ERRCODE='42501';
    END IF;
    UPDATE chat_schema.messages SET metadata=metadata-'reply'-'reply_to'
    WHERE metadata->>'reply_to' IN (SELECT id FROM chat_schema.messages WHERE sender_id=sender);
    UPDATE chat_schema.messages SET metadata=jsonb_set(metadata,'{mentions}',(metadata->'mentions')-sender,false)
    WHERE jsonb_typeof(metadata->'mentions')='array' AND jsonb_exists(metadata->'mentions',sender);
    UPDATE chat_schema.messages SET sender_id='deleted-account',sender_name='Deleted rider',
        content='[Message removed]',metadata='{}',idempotency_key=NULL,pinned=false WHERE sender_id=sender;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION auth_schema.scrub_erased_chat_sender() FROM PUBLIC;
CREATE TRIGGER scrub_erased_chat_sender AFTER INSERT OR UPDATE OF ride_cleanup_version
ON auth_schema.account_deletions FOR EACH ROW
WHEN (current_setting('ridersync.account_cleanup',true) = NEW.user_id::text)
EXECUTE FUNCTION auth_schema.scrub_erased_chat_sender();
