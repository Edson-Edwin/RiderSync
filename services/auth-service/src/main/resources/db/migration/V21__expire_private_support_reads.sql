-- A runtime login can expire old read receipts without deleting other audit records.
CREATE FUNCTION auth_schema.purge_expired_case_views() RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH removed AS (
        DELETE FROM auth_schema.audit_log
        WHERE action = 'CASE_VIEWED' AND created_at < now() - interval '90 days'
        RETURNING 1
    ) SELECT count(*) FROM removed;
$$;
REVOKE ALL ON FUNCTION auth_schema.purge_expired_case_views() FROM PUBLIC;
