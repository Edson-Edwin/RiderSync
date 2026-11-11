#!/usr/bin/env python3
"""Disposable real-service backend for native RiderSync testing (loopback:18001).

Uses already-built ridersync-render-*:test images. Email and routing are local
HTTP fixtures; PostGIS, Redis, Kafka and all application services are real.
Never reads .env or connects to production. No third-party Python dependencies.
"""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tests' / 'render'))
from smoke import FIXTURE, docker, ok, request  # noqa: E402

RUNTIME = ROOT / 'mobile' / 'build' / 'local-device-backend'
STATE = RUNTIME / 'state.json'
LABEL = 'io.ridersync.mobile-device'
PASSWORD = 'MobileTest123!'
SERVICES = ['auth', 'rides', 'rentals', 'events', 'chat', 'gps', 'realtime', 'media']
IMAGES = {service: f'ridersync-render-{service}:test' for service in SERVICES}
IMAGES['media'] = 'ridersync-dev-media-service'


def save(state):
    RUNTIME.mkdir(parents=True, exist_ok=True)
    fd = os.open(STATE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as stream:
        json.dump(state, stream, indent=2)


def load():
    if not STATE.exists():
        raise RuntimeError('No local backend. Run up first.')
    return json.loads(STATE.read_text())


def wait_for(state, name, path='/health/ready', timeout=180):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if request(state['urls'][name], path)[0] == 200:
                print(f'{name}: healthy', flush=True)
                return
        except (OSError, ValueError):
            pass
        container = state['prefix'] + '-' + name
        if docker('inspect', '--format', '{{.State.Running}}', container) != 'true':
            raise RuntimeError(f'{name} exited; inspect with docker logs {container}')
        time.sleep(1)
    raise RuntimeError(f'{name} did not become healthy; docker logs {container}')


def mailbox(state, email):
    mails = ok(state['urls']['fixture'], '/')
    return [mail for mail in mails if any(person.get('email') == email for person in mail.get('to', []))]


def otp(state, email, wait=0):
    deadline = time.monotonic() + wait
    while True:
        for mail in reversed(mailbox(state, email)):
            if 'verification' in mail.get('subject', '').lower():
                match = re.search(r'\b\d{6}\b', mail.get('textContent', ''))
                if match:
                    return match.group()
        if time.monotonic() >= deadline:
            raise RuntimeError(f'No verification email for {email} in local sink.')
        time.sleep(.5)


def seed(state):
    if state.get('seed'):
        print('Seed data already created; use down then up for a clean run.')
        return
    base = state['urls']['gateway']
    accounts = {}
    for kind, name in [('owner', 'Alex Coast'), ('rider', 'Jamie Rider')]:
        email = f'{kind}@mobile.test'
        status, _ = request(base, '/api/v1/auth/register', {
            'email': email, 'password': PASSWORD, 'full_name': name})
        if status not in (200, 201, 400, 409):
            raise RuntimeError(f'Registration failed with HTTP {status}')
        if status in (200, 201):
            session = ok(base, '/api/v1/auth/verify-otp', {'email': email, 'otp': otp(state, email, 45)})
        else:
            session = ok(base, '/api/v1/auth/login', {'email': email, 'password': PASSWORD})
        accounts[kind] = session
        token = session['access_token']
        ok(base, '/api/v1/users/me', {'full_name': name, 'phone_number': '+919000000001',
            'nationality': 'India', 'blood_group': 'O+', 'gender': 'Other',
            'date_of_birth': '1995-05-15', 'address': 'Kochi test address'}, token, 'PATCH')
        if not ok(base, '/api/v1/users/me/motorcycles', token=token):
            ok(base, '/api/v1/users/me/motorcycles', {'make': 'Honda', 'model': 'CB350',
                'year': 2025, 'license_plate': f'TEST-{kind.upper()}', 'is_primary': True,
                'displacement_cc': 350, 'owner_name': name}, token)
        if not ok(base, '/api/v1/users/me/emergency-contacts', token=token):
            ok(base, '/api/v1/users/me/emergency-contacts', {'name': 'Local Test Contact',
                'phone_number': '+919000000002', 'relationship': 'Friend'}, token)
    owner, rider = accounts['owner']['access_token'], accounts['rider']['access_token']
    tomorrow = dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=2)
    route = [{'sequence_order': i, 'location_name': name, 'latitude': lat,
              'longitude': lon, 'is_stopover': False}
             for i, (name, lat, lon) in enumerate([('Coastal start', 9, 76), ('Beach meeting point', 9.01, 76.01)])]
    def make_ride(title, privacy):
        return ok(base, '/api/v1/rides', {'title': title, 'description': 'Disposable native test ride; route geometry is a local fixture.',
            'privacy': privacy, 'vehicle_profile': 'motorcycle', 'scheduled_at': tomorrow.isoformat(),
            'start_location_name': route[0]['location_name'], 'end_location_name': route[-1]['location_name'],
            'waypoints': route}, owner)
    ride = make_ride('Coastal morning ride', 'PUBLIC')
    ok(base, f'/api/v1/rides/{ride["id"]}/join', {}, rider)
    private = make_ride('Friends-only sunset ride', 'PRIVATE')
    ok(base, f'/api/v1/rides/{private["id"]}/invite', {'email': 'rider@mobile.test'}, owner)
    for i in range(65):
        ok(base, '/api/v1/chat/messages', {'ride_id': ride['id'],
            'content': f'Crew message {i + 1:02d}: meet at the coastal starting point.'}, owner,
            headers={'Idempotency-Key': f'device-seed-{ride["id"]}-{i}'})
    event_ids = []
    for title, capacity in [('Weekend riders meetup', 20), ('Small workshop waitlist', 1)]:
        event = ok(base, '/api/v1/events', {'title': title, 'description': 'Disposable community event for native mobile flow verification.',
            'event_type': 'MEETUP', 'start_at': tomorrow.isoformat(),
            'end_at': (tomorrow + dt.timedelta(hours=2)).isoformat(),
            'location_name': 'Coastal meeting point', 'address': 'Local test venue',
            'latitude': 9.01, 'longitude': 76.01, 'capacity': capacity, 'is_paid': False}, owner)
        event_ids.append(event['id'])
        if capacity == 1:
            ok(base, f'/api/v1/events/{event["id"]}/rsvp', {}, owner)
            ok(base, f'/api/v1/events/{event["id"]}/rsvp', {}, rider)
    state['seed'] = {'accounts': {kind: {'email': f'{kind}@mobile.test', 'password': PASSWORD,
                      'user_id': session['user']['id']} for kind, session in accounts.items()},
                     'ride_id': ride['id'], 'private_ride_id': private['id'], 'event_ids': event_ids}
    save(state)
    print(json.dumps(state['seed'], indent=2))


def gateway_config(prefix):
    routes = {'auth': ['/api/v1/auth', '/api/v1/users', '/api/v1/admin'],
              'rides': ['/api/v1/rides', '/api/v1/routing', '/api/v1/geocoding'],
              'rentals': ['/api/v1/rent'], 'events': ['/api/v1/events'],
              'chat': ['/api/v1/chat'], 'gps': ['/api/v1/gps', '/api/v1/tracking'],
              'realtime': ['/api/v1/ws', '/ws/tracking'], 'media': ['/api/v1/media']}
    locations = ['location = /health { default_type application/json; return 200 \'{"local":true}\'; }',
                 f'location = /api/v1/users/me/tickets {{ proxy_pass http://{prefix}-events:8080; }}']
    for service, paths in routes.items():
        locations += [f'location {path} {{ proxy_pass http://{prefix}-{service}:8080; }}' for path in paths]
    return '''events {}\nhttp {
      access_log off;
      map $http_upgrade $connection_upgrade { default upgrade; '' close; }
      server { listen 8080; client_max_body_size 6m;
        proxy_http_version 1.1; proxy_buffering off; proxy_read_timeout 90s;
        proxy_set_header Host $host; proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header X-Forwarded-Proto $scheme;
    ''' + '\n'.join(locations) + '\nlocation / { return 404; }\n}}\n'


def up(port):
    if STATE.exists():
        state = load()
        print(f'Existing run {state["prefix"]}; checking health. Use down for a clean run.')
        health(state)
        if not state.get('seed'):
            seed(state)
        return
    with socket.socket() as check:
        check.bind(('127.0.0.1', port))
    for image in IMAGES.values():
        docker('image', 'inspect', image)
    prefix = 'rs-mobile-device-' + uuid.uuid4().hex[:8]
    state = {'prefix': prefix, 'port': port, 'urls': {}, 'seed': None}
    save(state)
    docker('network', 'create', '--label', f'{LABEL}={prefix}', prefix)

    def start(name, image, env=None, command=(), mount=None):
        args = ['run', '-d', '--name', prefix + '-' + name, '--network', prefix,
                '--label', f'{LABEL}={prefix}']
        if name not in ('db', 'redis', 'kafka'):
            args += ['-p', f'127.0.0.1:{port if name == "gateway" else ""}:8080']
        for key, value in (env or {}).items():
            args += ['-e', f'{key}={value}']
        if mount:
            args += ['-v', mount]
        docker(*args, image, *command)
        if name not in ('db', 'redis', 'kafka'):
            exposed = docker('port', prefix + '-' + name, '8080/tcp').split(':')[-1]
            state['urls'][name] = 'http://127.0.0.1:' + exposed
            save(state)
        return prefix + '-' + name

    db = start('db', 'postgis/postgis:15-3.3', {'POSTGRES_USER': 'test', 'POSTGRES_PASSWORD': 'test', 'POSTGRES_DB': 'render_test'})
    redis = start('redis', 'redis:7-alpine')
    kafka = start('kafka', 'confluentinc/cp-kafka:7.4.0', {
        'KAFKA_NODE_ID': '1', 'KAFKA_BROKER_ID': '1', 'KAFKA_PROCESS_ROLES': 'broker,controller',
        'KAFKA_LISTENER_SECURITY_PROTOCOL_MAP': 'CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT',
        'KAFKA_LISTENERS': 'PLAINTEXT://0.0.0.0:9092,CONTROLLER://0.0.0.0:9093',
        'KAFKA_ADVERTISED_LISTENERS': f'PLAINTEXT://{prefix}-kafka:9092',
        'KAFKA_CONTROLLER_LISTENER_NAMES': 'CONTROLLER', 'KAFKA_CONTROLLER_QUORUM_VOTERS': f'1@{prefix}-kafka:9093',
        'KAFKA_INTER_BROKER_LISTENER_NAME': 'PLAINTEXT', 'KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR': '1',
        'KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS': '0', 'CLUSTER_ID': 'ciMkDYQFQYCbPAhaWnARAA'})
    start('fixture', 'python:3.11-alpine', command=('python', '-u', '-c', FIXTURE))
    deadline = time.monotonic() + 60
    while True:
        try:
            docker('exec', db, 'pg_isready', '-h', '127.0.0.1', '-U', 'test', '-d', 'render_test')
            break
        except subprocess.CalledProcessError:
            if time.monotonic() > deadline:
                raise RuntimeError('PostGIS never became ready')
            time.sleep(1)
    common = {'PORT': '8080', 'JWT_SECRET': 'test-only-mobile-jwt-secret-with-at-least-32-characters',
              'CORS_ORIGINS': f'http://127.0.0.1:{port}', 'KAFKA_BOOTSTRAP_SERVERS': kafka + ':9092',
              'KAFKA_SECURITY_PROTOCOL': 'PLAINTEXT', 'KAFKA_SASL_MECHANISM': 'SCRAM-SHA-256',
              'KAFKA_USERNAME': 'test', 'KAFKA_PASSWORD': 'test', 'KAFKA_CA_PEM': 'unused-for-local-plaintext'}
    java = {**common, 'SPRING_PROFILES_ACTIVE': 'render',
            'SPRING_DATASOURCE_URL': f'jdbc:postgresql://{db}:5432/render_test',
            'SPRING_DATASOURCE_USERNAME': 'test', 'SPRING_DATASOURCE_PASSWORD': 'test',
            'REDIS_HOST': redis, 'REDIS_PORT': '6379', 'REDIS_PASSWORD': '', 'REDIS_SSL': 'false',
            'INTERNAL_API_TOKEN': 'test-only-mobile-internal-token-with-at-least-32-characters'}
    start('auth', 'ridersync-render-auth:test', {**java, 'BREVO_API_KEY': 'fixture-key',
        'EMAIL_FROM': 'local@mobile.test', 'EMAIL_API_URL': f'http://{prefix}-fixture:8080/email'})
    start('rides', 'ridersync-render-rides:test', {**java, 'AUTH_SERVICE_URL': f'http://{prefix}-auth:8080',
        'ROUTING_API_KEY': 'fixture-key', 'ROUTING_API_URL': f'http://{prefix}-fixture:8080',
        'GEOCODING_API_URL': f'http://{prefix}-fixture:8080'})
    start('rentals', 'ridersync-render-rentals:test', java)
    start('events', 'ridersync-render-events:test', {**common,
        'DB_URL': f'postgresql://test:test@{db}:5432/render_test', 'DB_SCHEMA': 'events_schema',
        'MIGRATIONS_ENABLED': 'true', 'REDIS_URL': f'redis://{redis}:6379', 'GOMEMLIMIT': '256MiB'})
    tracking = {**{k: v for k, v in common.items() if not k.startswith('KAFKA_')},
        'REDIS_URL': f'redis://{redis}:6379', 'RIDE_SERVICE_URL': f'http://{prefix}-rides:8080', 'TELEMETRY_MODE': 'redis'}
    start('chat', 'ridersync-render-chat:test', {**tracking,
        'DB_URL': f'postgres://test:test@{db}:5432/render_test?sslmode=disable'})
    start('gps', 'ridersync-render-gps:test', {**tracking, 'X_ZOHO_CATALYST_LISTEN_PORT': '8080'})
    start('realtime', 'ridersync-render-realtime:test', tracking)
    # Return relative media URLs so the phone resolves them through its own gateway.
    start('media', IMAGES['media'], {'PORT': '8080', 'JWT_SECRET': common['JWT_SECRET'],
        'MEDIA_DIR': '/data/uploads', 'UPLOAD_DIR': '/data/uploads', 'MEDIA_PUBLIC_BASE_URL': ''})
    config = RUNTIME / 'nginx.conf'
    config.write_text(gateway_config(prefix))
    start('gateway', 'nginx:alpine', mount=f'{config}:/etc/nginx/nginx.conf:ro,Z')
    health(state)
    seed(state)
    print(f'Gateway: {state["urls"]["gateway"]}/api/v1\nEmail/routing use fixtures, never outbound mail or real road calculations.')


def health(state):
    for name in SERVICES:
        wait_for(state, name, '/health' if name in ('auth', 'rides', 'rentals', 'media') else '/health/ready')
    wait_for(state, 'gateway', '/health', 20)


def down(state):
    prefix = state['prefix']
    # Only our labeled resources are removable, even if a state file is stale.
    ids = docker('ps', '-aq', '--filter', f'label={LABEL}={prefix}').split()
    if ids:
        docker('rm', '-fv', *ids)
    networks = docker('network', 'ls', '-q', '--filter', f'label={LABEL}={prefix}').split()
    for network in networks:
        docker('network', 'rm', network)
    STATE.unlink(missing_ok=True)
    print('Removed disposable backend containers, volumes and network.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['up', 'down', 'health', 'seed', 'otp', 'mail'])
    parser.add_argument('email', nargs='?')
    parser.add_argument('--port', type=int, default=18001)
    args = parser.parse_args()
    if args.port == 8001 or not 1024 <= args.port <= 65535:
        parser.error('Use a nonprivileged port other than 8001 (default: 18001).')
    try:
        if args.command == 'up':
            up(args.port)
        elif args.command == 'down':
            if STATE.exists(): down(load())
            else: print('No local backend to remove.')
        elif args.command in ('otp', 'mail'):
            if not args.email: parser.error('Supply the local test account email.')
            state = load()
            print(otp(state, args.email) if args.command == 'otp' else json.dumps(mailbox(state, args.email), indent=2))
        else:
            {'health': health, 'seed': seed}[args.command](load())
    except (RuntimeError, OSError, ValueError, AssertionError, subprocess.CalledProcessError) as error:
        detail = error.stderr if isinstance(error, subprocess.CalledProcessError) else str(error)
        print(f'Local backend failed: {detail}\nState: {STATE}\nUse down to remove this isolated run.', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
