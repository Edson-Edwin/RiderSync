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
import tempfile
import ipaddress
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tests' / 'render'))
from smoke import FIXTURE, docker, ok, request  # noqa: E402

RUNTIME = ROOT / 'mobile' / 'build' / 'local-device-backend'
STATE = RUNTIME / 'state.json'
LABEL = 'io.ridersync.mobile-device'
IMAGE_LABEL = LABEL + '.image'
PASSWORD = 'MobileTest123!'
SERVICES = ['auth', 'rides', 'rentals', 'events', 'chat', 'gps', 'realtime', 'media']
IMAGES = {service: f'ridersync-render-{service}:test' for service in SERVICES}
IMAGES['media'] = 'ridersync-dev-media-service'
MEMORY_LIMITS = {
    'db': '512m', 'kafka': '768m', 'auth': '512m', 'rides': '512m',
    'rentals': '512m', 'events': '384m',
}


def resource_limits(name):
    memory = MEMORY_LIMITS.get(name, '192m')
    return ['--cpus', '1', '--memory', memory, '--memory-swap', memory]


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
            detail = docker('inspect', '--format',
                            'exit={{.State.ExitCode}} oom={{.State.OOMKilled}}', container)
            log = RUNTIME / f'{container}.log'
            fd = os.open(log, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, 'w') as stream:
                subprocess.run(['docker', 'logs', '--tail', '220', container],
                               stdout=stream, stderr=subprocess.STDOUT, timeout=15, check=False)
            raise RuntimeError(f'{name} exited ({detail}); see {log}')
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


def public_fixture_summary(state):
    """Allowlist report fields; private state can contain login credentials."""
    seeded = state.get('seed', {})
    result = {key: seeded[key] for key in ('ride_id', 'private_ride_id', 'event_ids') if key in seeded}
    result['accounts'] = {
        kind: {key: account[key] for key in ('email', 'user_id') if key in account}
        for kind, account in seeded.get('accounts', {}).items()
    }
    rentals = state.get('rentals', {})
    result['rentals'] = {key: rentals[key] for key in (
        'agency_id', 'listing_ids', 'pending_booking_id', 'completed_booking_id',
        'owner_lifecycle_verified') if key in rentals}
    return result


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
    print(json.dumps(public_fixture_summary(state), indent=2))
    seed_rentals(state)


def seed_rentals(state):
    """Idempotent fixture setup through the same APIs used by the native app."""
    if not state.get('seed'):
        raise RuntimeError('Run seed first to create the disposable rider accounts.')
    base = state['urls']['gateway']
    sessions = {kind: ok(base, '/api/v1/auth/login', {
        'email': account['email'], 'password': account['password']})
        for kind, account in state['seed']['accounts'].items()}
    owner, rider = sessions['owner']['access_token'], sessions['rider']['access_token']
    fixture = state.setdefault('rentals', {})
    ok(base, '/api/v1/rent/owner/onboard', {'businessName': 'Coastal Test Rentals',
        'phone': '+919000000003', 'email': 'owner@mobile.test',
        'bio': 'Disposable agency for native booking verification.'}, owner)
    agency_status, agency = request(base, '/api/v1/rent/agencies/me', token=owner)
    if agency_status not in (200, 404):
        raise RuntimeError(f'Agency lookup failed with HTTP {agency_status}: {agency}')
    if agency_status == 404 or not agency:
        agency = ok(base, '/api/v1/rent/agencies', {'name': 'Coastal Test Rentals',
            'contactInfo': '+919000000003 · owner@mobile.test', 'latitude': 9.9, 'longitude': 76.2,
            'licenseNumber': 'LOCAL-TEST-AGENCY',
            'licenseValidity': (dt.date.today() + dt.timedelta(days=365)).isoformat(),
            'licensingAuthority': 'Local test fixture', 'address': 'Fort Kochi test pickup area'}, owner)
    fixture['agency_id'] = agency['id']
    save(state)

    # Exercise real authenticated media upload; the image is explicitly a logo,
    # not a claim to be a photograph of either disposable motorcycle.
    if not fixture.get('image_url'):
        boundary = 'ridersync-' + uuid.uuid4().hex
        image = (ROOT / 'mobile' / 'assets' / 'brand' / 'logo.png').read_bytes()
        multipart = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="local-test-logo.png"\r\n'
                     'Content-Type: image/png\r\n\r\n').encode() + image + f'\r\n--{boundary}--\r\n'.encode()
        upload = urllib.request.Request(base + '/api/v1/media/upload', data=multipart,
            headers={'Authorization': 'Bearer ' + owner, 'Content-Type': 'multipart/form-data; boundary=' + boundary})
        with urllib.request.urlopen(upload, timeout=30) as response:
            fixture['image_url'] = json.load(response)['url']
        save(state)

    garage = ok(base, '/api/v1/users/me/motorcycles', token=owner)
    existing = ok(base, '/api/v1/rent/my/listings', token=owner)
    listings = []
    for index, make, model, cc, daily in [(1, 'Honda', 'CB350', 350, 1200),
                                         (2, 'Royal Enfield', 'Classic 350', 349, 1500)]:
        plate = f'LOCAL-RENT-{index:02d}'
        motorcycle = next((bike for bike in garage if bike.get('license_plate') == plate), None)
        if motorcycle is None:
            motorcycle = ok(base, '/api/v1/users/me/motorcycles', {'make': make, 'model': model,
                'year': 2025, 'license_plate': plate, 'color': 'Black', 'displacement_cc': cc,
                'owner_name': 'Alex Coast', 'is_primary': False}, owner)
        listing = next((bike for bike in existing if bike.get('motorcycleId') == motorcycle['id']), None)
        if listing is None:
            listing = ok(base, '/api/v1/rent/bikes', {
                'motorcycleId': motorcycle['id'], 'agencyId': agency['id'], 'status': 'ACTIVE',
                'latitude': 9.9 + index * .001, 'longitude': 76.2 + index * .001,
                'hasRentalPermission': True, 'hasRc': True, 'hasPermit': True,
                'hasInsurance': True, 'hasPuc': True,
                'hourlyPrice': 150 + index * 25, 'dailyPrice': daily, 'monthlyPrice': daily * 20,
                'make': make, 'model': model, 'year': 2025, 'displacementCc': cc,
                'bikeTitle': f'{make} {model}', 'primaryImageUrl': fixture['image_url'],
                'description': 'Disposable test motorcycle with hourly, daily and monthly rates. Pickup near Fort Kochi. RiderSync logo is a local test image.',
                'photos': [{'mediaUrl': fixture['image_url'], 'displayOrder': 0}],
            }, owner)
        detail = ok(base, '/api/v1/rent/bikes/' + listing['id'], token=rider)
        for field in ['id', 'motorcycleId', 'ownerUserId', 'agencyId', 'agencyName', 'listingType',
                      'status', 'latitude', 'longitude', 'make', 'model', 'year', 'displacementCc',
                      'bikeTitle', 'description', 'primaryImageUrl', 'photos', 'hourlyPrice', 'dailyPrice', 'monthlyPrice']:
            assert detail.get(field) is not None and detail.get(field) != '', f'Missing rental detail {field}'
        assert all(detail.get(field) is True for field in ['hasRentalPermission', 'hasRc', 'hasPermit', 'hasInsurance', 'hasPuc'])
        assert all(detail[field] > 0 for field in ['hourlyPrice', 'dailyPrice', 'monthlyPrice'])
        listings.append(detail)
    fixture['listing_ids'] = [listing['id'] for listing in listings]
    fixture['search_location'] = {'name': 'Fort Kochi', 'latitude': 9.9, 'longitude': 76.2}
    save(state)
    for pricing in ['ALL', 'HOURLY', 'DAILY', 'MONTHLY']:
        nearby = ok(base, '/api/v1/rent/bikes/nearby?lat=9.9&lon=76.2&radius=10000&page=0&limit=20&paginate=true&sort=distance&pricing=' + pricing, token=rider)
        assert set(fixture['listing_ids']).issubset({bike['id'] for bike in nearby['data']}), f'Fleet missing from {pricing} filter'

    # Persist dates before requesting so a retry keeps exactly the same payload.
    if 'pending_period' not in fixture:
        start = dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=14)
        fixture['pending_period'] = {'startTime': start.isoformat(), 'endTime': (start + dt.timedelta(days=1)).isoformat()}
        # Book a valid pickup before exercising the owner's status transitions.
        pickup = start - dt.timedelta(days=7)
        fixture['completed_period'] = {'startTime': pickup.isoformat(), 'endTime': (pickup + dt.timedelta(days=1)).isoformat()}
        save(state)
    for kind, listing in [('pending', listings[1]), ('completed', listings[0])]:
        booking = ok(base, '/api/v1/rent/bookings', {'listingId': listing['id'],
            'pricingUnit': 'DAILY', **fixture[kind + '_period']}, rider,
            headers={'Idempotency-Key': f'local-device-{state["prefix"]}-{kind}'})
        fixture[kind + '_booking_id'] = booking['id']
        save(state)
        assert booking['unitPrice'] == listing['dailyPrice'] and booking['totalAmount'] == listing['dailyPrice']
        assert booking['paymentStatus'] == 'UNPAID'
        if kind == 'completed':
            for current, target in [('PENDING', 'CONFIRMED'), ('CONFIRMED', 'ACTIVE'), ('ACTIVE', 'COMPLETED')]:
                if booking['status'] == current:
                    ok(base, f'/api/v1/rent/bookings/{booking["id"]}/status?status={target}', token=owner, method='PATCH')
                    booking['status'] = target
    mine = ok(base, '/api/v1/rent/bookings/me', token=rider)
    completed = next(booking for booking in mine if booking['id'] == fixture['completed_booking_id'])
    assert completed['status'] == 'COMPLETED', completed
    owner_bookings = ok(base, '/api/v1/rent/owner/bookings', token=owner)
    assert fixture['pending_booking_id'] in {booking['id'] for booking in owner_bookings}
    fixture['owner_lifecycle_verified'] = True
    save(state)
    print(json.dumps(public_fixture_summary(state), indent=2))
    print('Rental fixture ready. Search Fort Kochi; log in as rider@mobile.test to book.\n'
          'Owner acceptance API: PATCH /api/v1/rent/bookings/{id}/status?status=CONFIRMED\n'
          'Then owner may transition CONFIRMED → ACTIVE → COMPLETED. No payment is collected.')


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


def up(port, browser_port=None):
    if STATE.exists():
        state = load()
        print(f'Existing run {state["prefix"]}; checking health. Use down for a clean run.')
        health(state)
        if not state.get('seed'):
            seed(state)
        return
    with socket.socket() as check:
        check.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        check.bind(('127.0.0.1', port))
    for image in IMAGES.values():
        docker('image', 'inspect', image)
    prefix = 'rs-mobile-device-' + uuid.uuid4().hex[:8]
    state = {'prefix': prefix, 'port': port, 'urls': {}, 'seed': None}
    save(state)
    docker('network', 'create', '--label', f'{LABEL}={prefix}', prefix)

    def start(name, image, env=None, command=(), mount=None):
        args = ['run', '-d', '--name', prefix + '-' + name, '--network', prefix,
                '--label', f'{LABEL}={prefix}', *resource_limits(name)]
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
        if name in SERVICES:
            path = '/health' if name in ('auth', 'rides', 'rentals', 'media') else '/health/ready'
            wait_for(state, name, path)
        return prefix + '-' + name

    db = start('db', 'postgis/postgis:15-3.3', {'POSTGRES_USER': 'test', 'POSTGRES_PASSWORD': 'test', 'POSTGRES_DB': 'render_test'})
    redis = start('redis', 'redis:7-alpine')
    kafka = start('kafka', 'confluentinc/cp-kafka:7.4.0', {
        'KAFKA_NODE_ID': '1', 'KAFKA_BROKER_ID': '1', 'KAFKA_PROCESS_ROLES': 'broker,controller',
        'KAFKA_HEAP_OPTS': '-Xms128m -Xmx256m',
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
    origins = [f'http://127.0.0.1:{port}']
    if browser_port is not None:
        origins.append(f'http://127.0.0.1:{browser_port}')
    common = {'PORT': '8080', 'JWT_SECRET': 'test-only-mobile-jwt-secret-with-at-least-32-characters',
              'CORS_ORIGINS': ','.join(origins), 'KAFKA_BOOTSTRAP_SERVERS': kafka + ':9092',
              'KAFKA_SECURITY_PROTOCOL': 'PLAINTEXT', 'KAFKA_SASL_MECHANISM': 'SCRAM-SHA-256',
              'KAFKA_USERNAME': 'test', 'KAFKA_PASSWORD': 'test', 'KAFKA_CA_PEM': 'unused-for-local-plaintext'}
    java = {**common, 'SPRING_PROFILES_ACTIVE': 'render',
            'SPRING_DATASOURCE_URL': f'jdbc:postgresql://{db}:5432/render_test',
            'SPRING_DATASOURCE_USERNAME': 'test', 'SPRING_DATASOURCE_PASSWORD': 'test',
            'REDIS_HOST': redis, 'REDIS_PORT': '6379', 'REDIS_PASSWORD': '', 'REDIS_SSL': 'false',
            'INTERNAL_API_TOKEN': 'test-only-mobile-internal-token-with-at-least-32-characters'}
    start('auth', 'ridersync-render-auth:test', {**java, 'BREVO_API_KEY': 'fixture-key',
        'EMAIL_FROM': 'local@mobile.test', 'EMAIL_API_URL': f'http://{prefix}-fixture:8080/email',
        # Operational delivery has a separate provider regression with a local HTTP sink.
        'OPERATIONAL_EMAIL_API_URL': 'http://127.0.0.1:1/email'})
    start('rides', 'ridersync-render-rides:test', {**java, 'AUTH_SERVICE_URL': f'http://{prefix}-auth:8080',
        'ROUTING_API_KEY': 'fixture-key', 'ROUTING_API_URL': f'http://{prefix}-fixture:8080',
        'GEOCODING_API_URL': f'http://{prefix}-fixture:8080'})
    start('rentals', 'ridersync-render-rentals:test', {**java, 'AUTH_SERVICE_URL': f'http://{prefix}-auth:8080'})
    start('events', 'ridersync-render-events:test', {**common, 'AUTH_SERVICE_URL': f'http://{prefix}-auth:8080',
        'DB_URL': f'postgresql://test:test@{db}:5432/render_test', 'DB_SCHEMA': 'events_schema',
        'MIGRATIONS_ENABLED': 'true', 'REDIS_URL': f'redis://{redis}:6379', 'GOMEMLIMIT': '256MiB'})
    tracking = {**{k: v for k, v in common.items() if not k.startswith('KAFKA_')},
        'REDIS_URL': f'redis://{redis}:6379', 'RIDE_SERVICE_URL': f'http://{prefix}-rides:8080', 'TELEMETRY_MODE': 'redis'}
    start('chat', 'ridersync-render-chat:test', {**tracking,
        'DB_URL': f'postgres://test:test@{db}:5432/render_test?sslmode=disable'})
    start('gps', 'ridersync-render-gps:test', {**tracking, 'X_ZOHO_CATALYST_LISTEN_PORT': '8080'})
    start('realtime', 'ridersync-render-realtime:test', tracking)
    # Return relative media URLs so the phone resolves them through its own gateway.
    start('media', IMAGES['media'], {'PORT': '8080', 'AUTH_SERVICE_URL': f'http://{prefix}-auth:8080', 'JWT_SECRET': common['JWT_SECRET'],
        'MEDIA_DIR': '/data/uploads', 'UPLOAD_DIR': '/data/uploads', 'MEDIA_PUBLIC_BASE_URL': ''})
    config = RUNTIME / 'nginx.conf'
    config.write_text(gateway_config(prefix))
    start('gateway', 'nginx:alpine', mount=f'{config}:/etc/nginx/nginx.conf:ro,Z')
    wait_for(state, 'gateway', '/health', 20)
    seed(state)
    print(f'Gateway: {state["urls"]["gateway"]}/api/v1\nEmail/routing use fixtures, never outbound mail or real road calculations.')


def health(state):
    for name in SERVICES:
        wait_for(state, name, '/health' if name in ('auth', 'rides', 'rentals', 'media') else '/health/ready')
    wait_for(state, 'gateway', '/health', 20)


def refresh(state, service):
    """Replace one application image, retaining this isolated run and its data."""
    if service not in SERVICES:
        raise RuntimeError('Refresh accepts only: ' + ', '.join(SERVICES))
    prefix = state['prefix']
    if not re.fullmatch(r'rs-mobile-device-[0-9a-f]{8}', prefix):
        raise RuntimeError('Invalid local backend prefix; refusing to replace containers.')
    name = prefix + '-' + service
    original = json.loads(docker('inspect', name))[0]
    if original.get('Config', {}).get('Labels', {}).get(LABEL) != prefix:
        raise RuntimeError('Service does not belong to this local backend run.')
    image_name = original['Config']['Image']
    restored_known_image = (image_name == original['Image'] and
        original['Config'].get('Labels', {}).get(IMAGE_LABEL) == IMAGES[service])
    if image_name != IMAGES[service] and not restored_known_image:
        raise RuntimeError('Service image does not match the fixed local test image map.')
    network = json.loads(docker('network', 'inspect', prefix))[0]
    if network.get('Labels', {}).get(LABEL) != prefix:
        raise RuntimeError('Network does not belong to this local backend run.')
    endpoint = original['NetworkSettings']['Networks'].get(prefix)
    if not endpoint or len(original['NetworkSettings']['Networks']) != 1:
        raise RuntimeError('Expected one dedicated local backend network.')
    address = str(ipaddress.IPv4Address(endpoint['IPAddress']))
    # HostConfig records an empty port for '-p 127.0.0.1::8080'; only
    # NetworkSettings records the assigned host port. Ignore unbound EXPOSE ports.
    bindings = {port: values for port, values in
                (original['NetworkSettings'].get('Ports') or {}).items() if values}
    ports = bindings.get('8080/tcp') or []
    if set(bindings) != {'8080/tcp'} or len(ports) != 1 or ports[0]['HostIp'] != '127.0.0.1':
        raise RuntimeError('Expected exactly one loopback-only service port.')
    port = int(ports[0]['HostPort'])
    if state['urls'].get(service) != f'http://127.0.0.1:{port}':
        raise RuntimeError('Stored service URL does not match its Docker port.')
    if original.get('Mounts'):
        raise RuntimeError('Unexpected mounted service storage; refusing to replace it.')
    # Check the rebuilt tag before stopping the working service.
    docker('image', 'inspect', IMAGES[service])
    snapshot = RUNTIME / f'refresh-{service}.json'
    fd = os.open(snapshot, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as stream:
        json.dump(original, stream, indent=2)

    def start_image(image, media_backup):
        args = ['run', '-d', '--name', name, '--network', prefix, '--ip', address,
                '--label', f'{LABEL}={prefix}', '--label', f'{IMAGE_LABEL}={IMAGES[service]}',
                '-p', f'127.0.0.1:{port}:8080', *resource_limits(service)]
        for value in original['Config'].get('Env', []):
            args += ['-e', value]
        docker(*args, image)
        wait_for(state, service,
                 '/health' if service in ('auth', 'rides', 'rentals', 'media') else '/health/ready')
        if media_backup is not None:
            docker('cp', str(media_backup) + '/.', name + ':/data/uploads')

    with tempfile.TemporaryDirectory(prefix=f'refresh-{service}-', dir=RUNTIME) as temporary:
        media_backup = Path(temporary) / 'uploads' if service == 'media' else None
        docker('stop', name)
        try:
            if media_backup is not None:
                media_backup.mkdir()
                docker('cp', name + ':/data/uploads/.', str(media_backup))
        except Exception:
            docker('start', name)
            raise
        docker('rm', name)
        try:
            start_image(IMAGES[service], media_backup)
        except Exception as failure:
            print(f'{service}: replacement failed; restoring the previous local image.', file=sys.stderr)
            # Never remove a container that does not match this run's label.
            replacement = docker('ps', '-aq', '--filter', f'name=^/{name}$',
                                 '--filter', f'label={LABEL}={prefix}').split()
            if replacement:
                docker('rm', '-f', *replacement)
            try:
                start_image(original['Image'], media_backup)
            except Exception as rollback:
                # Retain media bytes for manual recovery if both images fail.
                if media_backup is not None:
                    import shutil
                    shutil.copytree(media_backup, RUNTIME / 'media-refresh-recovery', dirs_exist_ok=True)
                raise RuntimeError(f'Replacement and rollback failed: {rollback}. Snapshot: {snapshot}') from failure
            raise RuntimeError(f'Rebuilt {service} was unhealthy; previous image restored.') from failure
    print(f'Refreshed {service}: {state["urls"][service]} (same network IP {address}). Seed data and sessions retained.')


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
    parser.add_argument('command', choices=['up', 'down', 'health', 'seed', 'seed-rentals', 'refresh', 'otp', 'mail'])
    parser.add_argument('target', nargs='?', help='email for otp/mail, service name for refresh')
    parser.add_argument('--port', type=int, default=18001)
    parser.add_argument('--browser-port', type=int, help='Allow an additional loopback browser origin on startup')
    args = parser.parse_args()
    if args.port == 8001 or not 1024 <= args.port <= 65535:
        parser.error('Use a nonprivileged port other than 8001 (default: 18001).')
    if args.browser_port is not None and (
            args.command != 'up' or args.browser_port in (8001, args.port) or not 1024 <= args.browser_port <= 65535):
        parser.error('--browser-port requires a separate, nonprivileged port on startup.')
    try:
        if args.command == 'up':
            up(args.port, args.browser_port)
        elif args.command == 'down':
            if STATE.exists(): down(load())
            else: print('No local backend to remove.')
        elif args.command == 'refresh':
            if args.target not in SERVICES:
                parser.error('Refresh accepts only: ' + ', '.join(SERVICES))
            refresh(load(), args.target)
        elif args.command in ('otp', 'mail'):
            if not args.target: parser.error('Supply the local test account email.')
            state = load()
            print(otp(state, args.target) if args.command == 'otp' else json.dumps(mailbox(state, args.target), indent=2))
        else:
            {'health': health, 'seed': seed, 'seed-rentals': seed_rentals}[args.command](load())
    except (RuntimeError, OSError, ValueError, AssertionError, subprocess.CalledProcessError) as error:
        detail = error.stderr if isinstance(error, subprocess.CalledProcessError) else str(error)
        print(f'Local backend failed: {detail}\nState: {STATE}\nUse down to remove this isolated run.', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
