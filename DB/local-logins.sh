#!/bin/sh
# Compose only. psql's password command hashes each secret on the client.
set -eu
select_password() {
    case "$1" in
        auth) password=$AUTH_DB_PASSWORD ;;
        rides) password=$RIDES_DB_PASSWORD ;;
        rentals) password=$RENTALS_DB_PASSWORD ;;
        events) password=$EVENTS_DB_PASSWORD ;;
        chat) password=$CHAT_DB_PASSWORD ;;
    esac
}

for app in auth rides rentals events chat; do
    select_password "$app"
    case "$password" in
        *'
'*) echo 'Use a single-line database password' >&2; exit 1 ;;
    esac
    # Compare fingerprints instead of echoing passwords or passing them to a process.
    fingerprint=$(printf '%s' "$password" | sha256sum | cut -d ' ' -f 1)
    case " ${seen:-} " in
        *" $fingerprint "*) echo 'Each database service requires a different password' >&2; exit 1 ;;
    esac
    [ -n "$password" ] && [ "$password" != "$PGPASSWORD" ] || { echo 'Service password must differ from the deployment credential' >&2; exit 1; }
    seen="${seen:-} $fingerprint"
done
for app in auth rides rentals events chat; do
    role="rs_${app}_login"
    exists=$(psql -XAt -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_roles WHERE rolname='$role'")
    if [ "$exists" = 0 ]; then
        psql -Xq -v ON_ERROR_STOP=1 -c "CREATE ROLE $role LOGIN"
    fi
    safe=$(psql -XAt -v ON_ERROR_STOP=1 -c "
        SELECT rolcanlogin AND rolinherit AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
            AND NOT EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles g ON g.oid=m.roleid
                            WHERE m.member=r.oid AND (g.rolname<>'rs_${app}' OR m.admin_option))
        FROM pg_roles r WHERE rolname='$role'")
    [ "$safe" = t ] || { echo "Unexpected privileges for $role" >&2; exit 1; }
    select_password "$app"
    # On retry after interrupted provisioning, also repair any role without a password.
    needs_password=$(psql -XAt -v ON_ERROR_STOP=1 -c "SELECT rolpassword IS NULL FROM pg_authid WHERE rolname='$role'")
    if [ "$needs_password" = t ]; then
        printf '%s\n%s\n' "$password" "$password" | psql -Xq -v ON_ERROR_STOP=1 -c "\\password $role"
    fi
    psql -Xq -v ON_ERROR_STOP=1 <<SQL
GRANT rs_${app} TO $role;
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), '$role') \gexec
SQL
done
