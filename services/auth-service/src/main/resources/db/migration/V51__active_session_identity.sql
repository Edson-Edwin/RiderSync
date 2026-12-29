-- Auth owns account status and roles. Callers verify the signed subject and the
-- live token revocation record before using this narrow projection.
CREATE FUNCTION auth_schema.active_session_identity_v1(subject_id uuid)
RETURNS TABLE(user_id uuid, role text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT u.id, coalesce(u.role, 'ROLE_USER')::text
  FROM auth_schema.users AS u
  WHERE u.id = subject_id AND u.is_active IS TRUE
$$;

REVOKE ALL ON FUNCTION auth_schema.active_session_identity_v1(uuid) FROM PUBLIC;
