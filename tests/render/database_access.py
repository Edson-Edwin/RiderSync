"""Exercise the migration owner and isolated service logins in the disposable PostGIS suite."""
import datetime as dt
from pathlib import Path
import os
import secrets
import subprocess

ROOT = Path(__file__).resolve().parents[2]


def psql(container, owner, db, sql):
    subprocess.run(['docker', 'exec', '-i', container, 'psql', '-Xq', '-v', 'ON_ERROR_STOP=1',
                    '-U', owner, '-d', db], text=True, input=sql, check=True)


def prepare(network, container):
    db = 'render_test'
    owner = 'test'
    jdbc = f'jdbc:postgresql://{container}:5432/{db}'
    owner_url = f'postgresql://{owner}:test@{container}:5432/{db}?sslmode=disable'
    psql(container, owner, db, (ROOT / 'deploy/aiven/bootstrap.sql').read_text())
    migration_args = ['docker', 'run', '--rm', '--network', network]
    for service, schema in [('auth', 'auth_schema'), ('ride', 'rides_schema'), ('rental', 'rental_schema')]:
        path = ROOT / 'services' / f'{service}-service/src/main/resources/db/migration'
        migration_args.extend(['-v', f'{path}:/migrations/{schema}:ro'])
    subprocess.run([*migration_args, '-e', 'RIDERSYNC_MIGRATION_ROOT=/migrations', '-e',
                    f'SPRING_DATASOURCE_URL={jdbc}', '-e', 'SPRING_DATASOURCE_USERNAME=test', '-e',
                    'SPRING_DATASOURCE_PASSWORD=test', 'ridersync-render-auth:test'], check=True)
    subprocess.run(['docker', 'run', '--rm', '--network', network, '-e', 'RIDERSYNC_MIGRATE_ONLY=true',
                    '-e', 'DB_SCHEMA=events_schema', '-e', f'DB_URL={owner_url}', 'ridersync-render-events:test'], check=True)
    chat_schema = (ROOT / 'services/chat-service/migrations/schema.sql').read_text()
    psql(container, owner, db, 'BEGIN;\n' + chat_schema + '\nCOMMIT;')
    psql(container, owner, db, (ROOT / 'DB/runtime-access.sql').read_text())

    services = {}
    login_env = {'PGUSER': owner, 'PGDATABASE': db, 'PGPASSWORD': 'test'}
    for service in ('auth', 'rides', 'rentals', 'events', 'chat'):
        role = f'rs_{service}_login'
        password = secrets.token_hex(24)
        login_env[service.upper() + '_DB_PASSWORD'] = password
        services[service] = ({'DB_URL': f'postgresql://{role}:{password}@{container}:5432/{db}?sslmode=disable',
                              'MIGRATIONS_ENABLED': 'false'} if service in ('events', 'chat') else
                             {'SPRING_DATASOURCE_USERNAME': role, 'SPRING_DATASOURCE_PASSWORD': password,
                              'SPRING_FLYWAY_ENABLED': 'false'})
    args = ['docker', 'exec', '-i']
    for key in login_env:
        args.extend(['-e', key])
    subprocess.run([*args, container, 'sh', '-s'], env={**os.environ, **login_env}, text=True,
                   input=(ROOT / 'DB/local-logins.sh').read_text(), check=True)
    return services


def verify(container, owner, db):
    psql(container, owner, db, (Path(__file__).with_name('runtime_access.sql')).read_text())

    def login(role, password, expected_denial=None):
        cmd = ['docker', 'exec', '-e', 'PGPASSWORD', container, 'psql', '-XqAt', '-h', '127.0.0.1',
               '-U', role, '-d', db, '-c', "SELECT has_table_privilege(current_user,'rides_schema.rides','INSERT')"]
        result = subprocess.run(cmd, env={**os.environ, 'PGPASSWORD': password}, text=True, capture_output=True)
        if expected_denial is None:
            assert result.returncode == 0 and result.stdout.strip() == 't', 'Replacement login lacks service access'
        else:
            assert result.returncode != 0 and expected_denial in result.stderr, 'Expected a denied connection'

    roles = ['rs_rotation_' + secrets.token_hex(8) for _ in range(2)]
    passwords = [secrets.token_hex(24) for _ in roles]
    try:
        for role, password in zip(roles, passwords):
            psql(container, owner, db, f"CREATE ROLE {role} LOGIN PASSWORD '{password}'; GRANT rs_rides TO {role};")
            login(role, password, 'permission denied for database')
            psql(container, owner, db, f"SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), '{role}') "
                                       "\\gexec")
            login(role, password)
        # Keep an authenticated connection open across NOLOGIN, then drain that exact login.
        cmd = ['docker', 'exec', '-i', '-e', 'PGPASSWORD', container, 'psql', '-XqAt', '-h', '127.0.0.1',
               '-U', roles[0], '-d', db]
        with subprocess.Popen(cmd, env={**os.environ, 'PGPASSWORD': passwords[0]}, text=True,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as old:
            try:
                old.stdin.write("SELECT pg_backend_pid();\n")
                old.stdin.flush()
                backend = int(old.stdout.readline())
                psql(container, owner, db, f'ALTER ROLE {roles[0]} NOLOGIN')
                login(roles[0], passwords[0], 'not permitted to log in')
                old.stdin.write("SELECT 1;\n")
                old.stdin.flush()
                assert old.stdout.readline().strip() == '1', 'Expected the existing session to require draining'
                psql(container, owner, db, f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                                           f"WHERE usename='{roles[0]}' AND pid={backend} AND datname=current_database()")
                old.communicate(input="SELECT 1;\n", timeout=10)
                assert old.returncode != 0, 'Retired session was able to continue'
            finally:
                if old.poll() is None:
                    old.kill()
        login(roles[1], passwords[1])
    finally:
        # Remove the per-database grants before the disposable cluster roles.
        psql(container, owner, db, f"SELECT format('REVOKE CONNECT ON DATABASE %I FROM %I', current_database(), rolname) "
                                   f"FROM pg_roles WHERE rolname IN ('{roles[0]}','{roles[1]}') \\gexec\n"
                                   f"DROP ROLE IF EXISTS {roles[0]}, {roles[1]};")
    print('database: runtime privileges, notice transfer and overlapping login rotation passed', flush=True)


def verify_erasure(auth, rides, events, chat, rider_token, reviewer_token, query):
    from smoke import ok, request
    from uuid import UUID
    rider_id = UUID(ok(auth, '/api/v1/users/me', token=rider_token)['id'])
    reviewer_id = UUID(ok(auth, '/api/v1/users/me', token=reviewer_token)['id'])
    # Fixture provisioning for the reviewer. Every user action below goes through the real API.
    query(f"UPDATE auth_schema.users SET role='ROLE_ADMIN' WHERE id='{reviewer_id}'")
    ride = ok(rides, '/api/v1/rides', {'title': 'Erasure fixture', 'privacy': 'PRIVATE',
              'departure_mode': 'IMMEDIATE', 'waypoints': [{'sequence_order': 0, 'latitude': 9, 'longitude': 76},
                                                           {'sequence_order': 1, 'latitude': 9.01, 'longitude': 76.01}]}, rider_token)
    ride_id = UUID(ride['id'])
    event = ok(events, '/api/v1/events', {'title': 'Erasure fixture event', 'description': 'Disposable erasure test event',
               'event_type': 'MEETUP', 'start_at': (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=2)).isoformat(),
               'location_name': 'Fixture', 'latitude': 9, 'longitude': 76, 'capacity': 5}, rider_token)
    event_id = UUID(event['id'])
    if chat:
        ok(chat, '/api/v1/chat/messages', {'ride_id': str(ride_id), 'content': 'Fixture'}, rider_token,
           headers={'Idempotency-Key': str(ride_id)})
    case = ok(auth, '/api/v1/users/me/support-cases', {'subject': 'Fixture', 'description': 'Fixture',
              'reference_type': 'RIDE', 'reference_id': str(ride_id)}, rider_token)
    case_id = UUID(case['id'])
    ok(auth, f'/api/v1/admin/operations/cases/{case_id}/claim', {}, reviewer_token)
    ok(auth, '/api/v1/admin/operations/cases?status=IN_REVIEW', token=reviewer_token)
    assert query(f"SELECT count(*) FROM auth_schema.audit_log WHERE action='CASE_VIEWED' AND target_id='{case_id}'") == '1'
    for _ in range(2):
        ok(auth, f'/api/v1/admin/users/{rider_id}', token=reviewer_token, method='DELETE')
    counts = query(f"""SELECT (SELECT count(*) FROM auth_schema.users WHERE id='{rider_id}'),
                 (SELECT count(*) FROM rides_schema.rides WHERE id='{ride_id}'),
                 (SELECT count(*) FROM auth_schema.account_deletions WHERE user_id='{rider_id}')""")
    assert counts == '0|0|1', 'Erasure did not remove account, ride or retain exactly one receipt'
    assert query(f"SELECT count(*) FROM events_schema.events WHERE id='{event_id}' AND status='DELETED'") == '1'
    assert query(f"SELECT count(*) FROM chat_schema.messages WHERE ride_id='{ride_id}'") == '0'
    assert request(auth, '/api/v1/users/me', token=rider_token)[0] == 401
    print('database: support reference, reviewer access audit, account erasure, retry and revoked session passed', flush=True)
