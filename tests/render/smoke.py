#!/usr/bin/env python3
"""Run four real deployment images at 512 MiB / 0.1 CPU with isolated test data.

Docker and network access are required. Email/routing use HTTP fixtures, never
production credentials. The database, Kafka and Redis are real isolated servers.
All containers/network created by this script are removed even on failure.
"""
from publication_recovery import book_after_lost_response, publish_after_lost_response, rsvp_after_lost_response

import argparse
import os
import socket
import datetime as dt
import json
from pathlib import Path
import re
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = r'''
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
emails = []
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self):
        self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers()
        reply = {'features':[{'geometry':{'coordinates':[76.2,9.9]},'properties':{'name':'Fort Kochi','city':'Kochi','country':'India'}}]} if self.path.startswith(('/api/','/reverse')) else emails
        self.wfile.write(json.dumps(reply).encode())
    def do_POST(self):
        if self.headers.get('Transfer-Encoding','').lower() == 'chunked':
            chunks=[]
            while True:
                size=int(self.rfile.readline().strip().split(b';')[0],16)
                if size == 0:
                    self.rfile.readline(); break
                chunks.append(self.rfile.read(size)); self.rfile.read(2)
            data=json.loads(b''.join(chunks))
        else:
            data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path == '/email':
            emails.append(data); reply = {'messageId':'test-accepted'}; status=201
        elif self.path.endswith('/geojson'):
            reply={'features':[{'geometry':{'type':'LineString','coordinates':[[76,9],[76.005,9.008],[76.01,9.01]]},'properties':{'summary':{'distance':25000,'duration':2700},'segments':[{'steps':[{'instruction':'Head north'},{'instruction':'Arrive'}]}]}}]}; status=200
        elif 'matrix' in self.path:
            n=len(data['locations']); reply={'distances':[[abs(i-j)*1000 for j in range(n)] for i in range(n)]}; status=200
        else:
            reply={'routes':[{'summary':{'distance':25000,'duration':2700}}]}; status=200
        self.send_response(status); self.send_header('Content-Type','application/json'); self.end_headers()
        self.wfile.write(json.dumps(reply).encode())
ThreadingHTTPServer(('0.0.0.0',8080),Handler).serve_forever()
'''


def docker(*args):
    result = subprocess.run(['docker', *args], check=True, text=True, capture_output=True)
    return result.stdout.strip()


def request(base, path, body=None, token=None, method=None, headers=None):
    values = {'Content-Type': 'application/json', **(headers or {})}
    if token:
        values['Authorization'] = 'Bearer ' + token
    req = urllib.request.Request(base + path, data=json.dumps(body).encode() if body is not None else None,
                                 headers=values, method=method)
    try:
        with urllib.request.urlopen(req, timeout=100) as response:
            payload = response.read()
            return response.status, json.loads(payload) if payload else None
    except urllib.error.HTTPError as error:
        payload = error.read().decode()
        try: payload = json.loads(payload)
        except ValueError: pass
        return error.code, payload


def ok(base, path, body=None, token=None, method=None, headers=None):
    status, result = request(base, path, body, token, method, headers)
    if status not in (200, 201, 204):
        raise AssertionError(f'{method or ("POST" if body is not None else "GET")} {path.split("?")[0]}: {status}')
    return result


def verify_browser_publication(rides, token, query, port=0):
    with tempfile.NamedTemporaryFile(mode='w') as token_file:
        token_file.write(token)
        token_file.flush()
        output = subprocess.check_output(
            ['node', 'scripts/browser-publication.cjs', token_file.name, rides],
            cwd=ROOT / 'frontend', text=True, timeout=120,
            env={**os.environ, 'PUBLICATION_BROWSER_PORT': str(port)},
        )
    receipt = json.loads(output.strip().splitlines()[-1])
    ride = uuid.UUID(receipt['id'])
    title = 'chromium-recovery-' + str(uuid.UUID(receipt['title'].removeprefix('chromium-recovery-')))
    assert receipt['recovered'] is True and receipt['title'] == title
    counts = query(f"""SELECT
      (SELECT count(*) FROM rides_schema.rides WHERE title='{title}'),
      (SELECT count(*) FROM rides_schema.ride_publication_receipts WHERE ride_id='{ride}')""")
    assert counts == '1|1', 'Expected one ride and receipt after Chromium reloaded and retried'
    print('browser: recovered the original ride after reload, one persisted ride and receipt', flush=True)


def verify_erasure(auth, rentals, owner_token, rider, query):
    # Claim a separate administrator only in the disposable shared database.
    target = uuid.UUID(rider['user']['id'])
    query("UPDATE auth_schema.users SET role='ROLE_ADMIN' WHERE email='logout-fixture@example.com'")
    admin = ok(auth, '/api/v1/auth/login', {'email':'logout-fixture@example.com',
                                            'password':'RenderTest123!'})['access_token']
    booking = uuid.UUID(query(f"SELECT id FROM rental_schema.bookings WHERE renter_user_id='{target}'"))
    path = f'/api/v1/rent/bookings/{booking}/status?status='
    for state in ('CONFIRMED', 'ACTIVE'):
        ok(rentals, path+state, token=owner_token, method='PATCH')
    deletion = f'/api/v1/admin/users/{target}'
    assert request(auth, deletion, token=admin, method='DELETE')[0] == 409
    def counts():
        return query(f"""SELECT (SELECT count(*) FROM auth_schema.users WHERE id='{target}'),
            (SELECT count(*) FROM auth_schema.account_deletions WHERE user_id='{target}'),
            (SELECT status FROM rental_schema.bookings WHERE id='{booking}')""")
    assert counts() == '1|0|ACTIVE'
    ok(rentals, path+'COMPLETED', token=owner_token, method='PATCH')
    for _ in range(2):
        assert request(auth, deletion, token=admin, method='DELETE')[0] == 204
        assert counts() == '0|1|COMPLETED'
    print('erasure: active rental blocked deletion, completion and idempotent retry passed', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser-publication', action='store_true', help='Verify ride recovery in Chromium using the current fixture')
    parser.add_argument('--skip-build', action='store_true')
    runtime = parser.add_mutually_exclusive_group()
    runtime.add_argument('--go-builds', type=Path, help='Local migration builds directory with auth, ride, rental and migrate/')
    runtime.add_argument('--go-images', action='store_true', help='Use the Go Compose images and migration job')
    parser.add_argument('--hybrid', action='store_true', help='Also verify chat, realtime and Catalyst GPS with real auth/ride membership')
    args = parser.parse_args()
    if args.go_images and not args.skip_build:
        parser.error('Build the migration Compose images first and use --skip-build')
    if args.go_builds:
        args.go_builds = args.go_builds.resolve(strict=True)
        if not args.skip_build:
            parser.error('Use --skip-build with local Go migration artifacts')
    browser_port = 0
    allowed_origins = 'https://frontend.example'
    if args.browser_publication:
        # Register the test browser's exact Origin for this isolated deployment.
        with socket.socket() as local:
            local.bind(('127.0.0.1', 0))
            browser_port = local.getsockname()[1]
        allowed_origins += f',http://127.0.0.1:{browser_port}'
    if not args.skip_build:
        for service, image in [('auth-service','auth'), ('ride-service','rides'), ('rental-service','rentals'), ('event-service','events')]:
            subprocess.run(['docker', 'build', '-t', f'ridersync-render-{image}:test', str(ROOT/'services'/service)], check=True)
    if args.hybrid and not args.skip_build:
        for service, name in [('chat-service','chat'),('gps-service','gps'),('websocket-service','realtime')]:
            subprocess.run(['docker','build','-t',f'ridersync-render-{name}:test','-f',str(ROOT/'services'/service/'Dockerfile'),str(ROOT)],check=True)
    prefix = 'rs-render-test-' + uuid.uuid4().hex[:8]
    containers = []
    network = docker('network', 'create', prefix)

    def start(name, image, env, public=False, limited=False, command=()):
        binary = {'auth': 'auth', 'rides': 'ride', 'rentals': 'rental'}.get(name)
        name = prefix + '-' + name
        values = ['run', '-d', '--name', name, '--network', prefix]
        if args.go_images and binary:
            image = f'ridersync-{binary}-go:local'
        if args.go_builds and binary:
            image = 'alpine:3.23'
            executable = (args.go_builds / binary).resolve(strict=True)
            values += ['--user','65532:65532','-v',f'{executable}:/service:ro','--entrypoint','/service']
        if args.go_builds and name.endswith(('-chat', '-gps', '-realtime')):
            short = name.split('-')[-1]
            executable = args.go_builds / ('websocket' if short == 'realtime' else short)
            values += ['-v',f'{executable}:/service:ro','--entrypoint','/service']
        if public: values += ['-p', '127.0.0.1::8080']
        if limited: values += ['--memory', '512m', '--memory-swap', '512m', '--cpus', '0.1']
        for key, value in env.items(): values += ['-e', f'{key}={value}']
        docker(*values, image, *command)
        containers.append(name)
        if public:
            port = docker('port', name, '8080/tcp').split(':')[-1]
            return 'http://127.0.0.1:' + port
        return name

    try:
        database = start('db', 'postgis/postgis:15-3.3', {'POSTGRES_USER':'test','POSTGRES_PASSWORD':'test','POSTGRES_DB':'render_test'})
        redis = start('redis', 'redis:7-alpine', {})
        kafka = start('kafka', 'confluentinc/cp-kafka:7.4.0', {
            'KAFKA_NODE_ID':'1', 'KAFKA_BROKER_ID':'1', 'KAFKA_PROCESS_ROLES':'broker,controller',
            'KAFKA_LISTENER_SECURITY_PROTOCOL_MAP':'CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT',
            'KAFKA_LISTENERS':'PLAINTEXT://0.0.0.0:9092,CONTROLLER://0.0.0.0:9093',
            'KAFKA_ADVERTISED_LISTENERS':f'PLAINTEXT://{prefix}-kafka:9092',
            'KAFKA_CONTROLLER_LISTENER_NAMES':'CONTROLLER', 'KAFKA_CONTROLLER_QUORUM_VOTERS':f'1@{prefix}-kafka:9093',
            'KAFKA_INTER_BROKER_LISTENER_NAME':'PLAINTEXT', 'KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR':'1',
            'KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS':'0', 'CLUSTER_ID':'ciMkDYQFQYCbPAhaWnARAA'})
        fixture = start('fixture', 'python:3.11-alpine', {}, public=True, command=('python', '-u', '-c', FIXTURE))
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            try:
                docker('exec', database, 'pg_isready', '-h', '127.0.0.1', '-U', 'test', '-d', 'render_test')
                break
            except subprocess.CalledProcessError: time.sleep(1)
        else:
            raise RuntimeError('PostgreSQL did not accept TCP connections')
        if args.go_images or args.go_builds:
            runner = ['ridersync-schema-migration:local']
            if args.go_builds:
                runner = ['-v', f'{args.go_builds}/migrate:/migrate:ro', 'eclipse-temurin:21-jre-alpine',
                          'java', '-Xmx96m', '-XX:+UseSerialGC', '-cp', '/migrate:/migrate/BOOT-INF/lib/*',
                          'SchemaMigration']
            docker('run', '--rm', '--network', prefix, '-e', 'PGUSER=test', '-e', 'PGPASSWORD=test',
                   '-e', f'JDBC_URL=jdbc:postgresql://{database}:5432/render_test', *runner, 'shared')
        common = {'PORT':'8080', 'AUTH_SERVICE_URL':f'http://{prefix}-auth:8080', 'JWT_SECRET':'test-only-render-jwt-secret-with-at-least-32-characters',
            'CORS_ORIGINS':allowed_origins, 'KAFKA_BOOTSTRAP_SERVERS':kafka+':9092',
            'KAFKA_SECURITY_PROTOCOL':'PLAINTEXT', 'KAFKA_SASL_MECHANISM':'SCRAM-SHA-256',
            'KAFKA_USERNAME':'test', 'KAFKA_PASSWORD':'test', 'KAFKA_CA_PEM':'unused-with-plaintext-test-broker'}
        java = {**common, 'SPRING_PROFILES_ACTIVE':'render',
            'SPRING_DATASOURCE_URL':f'jdbc:postgresql://{database}:5432/render_test',
            'SPRING_DATASOURCE_USERNAME':'test','SPRING_DATASOURCE_PASSWORD':'test',
            'REDIS_HOST':redis, 'REDIS_PORT':'6379','REDIS_PASSWORD':'','REDIS_SSL':'false',
            'INTERNAL_API_TOKEN':'test-only-internal-token-with-at-least-32-characters'}
        auth = start('auth', 'ridersync-render-auth:test', {**java, 'BREVO_API_KEY':'fixture-key', 'EMAIL_FROM':'verified@example.com',
            'EMAIL_API_URL':f'http://{prefix}-fixture:8080/email'}, public=True, limited=True)
        rides = start('rides', 'ridersync-render-rides:test', {**java, 'AUTH_IDENTITY_MODE':'database',
            'ROUTING_API_KEY':'fixture-key', 'ROUTING_API_URL':f'http://{prefix}-fixture:8080', 'GEOCODING_API_URL':f'http://{prefix}-fixture:8080'}, public=True, limited=True)
        rentals = start('rentals', 'ridersync-render-rentals:test', java, public=True, limited=True)
        events = start('events', 'ridersync-render-events:test', {**common,
            'DB_URL':f'postgresql://test:test@{database}:5432/render_test', 'DB_SCHEMA':'events_schema',
            'MIGRATIONS_ENABLED':'true', 'REDIS_URL':f'redis://{redis}:6379', 'GOMEMLIMIT':'256MiB'}, public=True, limited=True)
        for name, base, path in [('auth',auth,'/health'),('rides',rides,'/health'),('rentals',rentals,'/health'),('events',events,'/health/ready')]:
            deadline = time.monotonic() + 300
            while True:
                try:
                    if request(base, path)[0] == 200: break
                except (OSError, ValueError): pass
                if docker('inspect', '--format', '{{.State.Running}}', prefix+'-'+name) != 'true':
                    raise AssertionError(name + ' exited before becoming healthy')
                if time.monotonic() >= deadline: raise AssertionError(name + ' never became healthy')
                time.sleep(2)
            print(name + ': healthy under 512 MiB / 0.1 CPU', flush=True)
            status, _ = request(base, '/api/v1/events' if name=='events' else '/api/v1/auth/login' if name=='auth' else '/api/v1/'+('rides' if name=='rides' else 'rent/bikes'),
                                method='OPTIONS', headers={'Origin':'https://frontend.example','Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'})
            assert status in (200,204), (name, status)

        def mailbox(email, word):
            deadline = time.monotonic() + 45
            while time.monotonic() < deadline:
                for mail in ok(fixture, '/'):
                    if mail['to'][0]['email']==email and word in mail['subject'].lower(): return mail['textContent']
                time.sleep(1)
            raise AssertionError('Email was not acknowledged by the HTTP fixture')

        def register(email):
            ok(auth, '/api/v1/auth/register', {'email':email,'password':'RenderTest123!','full_name':'Demo Rider'})
            otp = re.search(r'\b\d{6}\b', mailbox(email, 'verification')).group()
            return ok(auth, '/api/v1/auth/verify-otp', {'email':email,'otp':otp})

        owner = register('owner@example.com'); rider = register('rider@example.com')
        token = owner['access_token']; rider_token = rider['access_token']
        assert ok(auth, '/api/v1/users/me', token=token)['id'] == owner['user']['id']
        assert request(auth, '/api/v1/internal/users/by-email?email=rider@example.com')[0] == 401
        ok(auth, '/api/v1/auth/refresh', {'refresh_token':owner['refresh_token']})
        ok(auth, '/api/v1/auth/password-reset-request', {'email':'rider@example.com'})
        reset = re.search(r'[0-9a-f-]{36}', mailbox('rider@example.com','reset')).group()
        ok(auth, '/api/v1/auth/password-reset-confirm', {'token':reset,'new_password':'UpdatedRender123!'})
        assert request(auth, '/api/v1/auth/refresh', {'refresh_token':rider['refresh_token']})[0] == 401
        rider = ok(auth, '/api/v1/auth/login', {'email':'rider@example.com','password':'UpdatedRender123!'})
        rider_token = rider['access_token']
        print('auth: OTP, login, refresh, password reset and internal access protection passed', flush=True)

        # Process readiness can precede the first authenticated cross-service request
        # on throttled cold instances. Probe a read before exercising writes.
        for attempt in range(1, 6):
            status, _ = request(rides, '/api/v1/rides/stats/me', token=token)
            if status == 200:
                print(f'authenticated ride service ready on probe {attempt}', flush=True)
                break
            if status != 503 or attempt == 5:
                raise AssertionError(f'authenticated ride readiness failed with HTTP {status}')
            time.sleep(1)

        # Keep the session stores live while taking the Auth process out of the path.
        revoked = register('logout-fixture@example.com')['access_token']
        ok(auth, '/api/v1/auth/logout', token=revoked, method='POST')
        docker('pause', prefix+'-auth')
        try:
            ok(rides, '/api/v1/rides/stats/me', token=token)
            assert request(rides, '/api/v1/rides/stats/me', token=revoked)[0] == 401
        finally:
            docker('unpause', prefix+'-auth')
        print('rides: authenticated stats available during Auth process outage', flush=True)

        mapped = ok(rides, '/api/v1/routing/calculate-route', {'waypoints':[{'latitude':9,'longitude':76},{'latitude':9.01,'longitude':76.01}],'vehicle_profile':'motorcycle'}, token)
        assert mapped['geometry']['type']=='LineString' and len(mapped['geometry']['coordinates'])==3
        assert mapped['distance_meters']==25000 and len(mapped['instructions'])==2
        assert ok(rides, '/api/v1/geocoding/search?q=Kochi')['results'][0]['name']=='Fort Kochi, Kochi, India'
        assert ok(rides, '/api/v1/geocoding/reverse?lat=9.9&lon=76.2')['latitude']==9.9
        assert request(rides, '/api/v1/routing/calculate-route', {'waypoints':[]})[0]==401
        assert request(rides, '/api/v1/rides/admin/analytics/growth', token=rider_token)[0]==403
        print('maps: authenticated road geometry, instructions, location search/reverse and admin isolation passed',flush=True)

        def query(sql):
            return docker('exec', database, 'psql', '-U', 'test', '-d', 'render_test', '-Atc', sql)

        if args.browser_publication:
            verify_browser_publication(rides, token, query, browser_port)

        ride = publish_after_lost_response(rides, token, {'privacy':'PUBLIC','waypoints':[
            {'sequence_order':i+1,'latitude':9+i*0.01,'longitude':76+i*0.01} for i in range(3)]},
            query)
        ride_id = ride['id']
        assert ride['total_distance_km']==25
        ok(rides, f'/api/v1/rides/{ride_id}/optimize', {}, token)
        ok(rides, f'/api/v1/rides/{ride_id}/invite', {'email':'rider@example.com'}, token)
        assert request(rides, f'/api/v1/rides/{ride_id}', method='DELETE', token=rider_token)[0] == 403
        print('rides: creation, hosted matrix, cross-service invitation and ownership passed', flush=True)

        ok(rentals, '/api/v1/rent/owner/onboard', {'businessName':'Test Rentals'}, token)
        agency = ok(rentals, '/api/v1/rent/agencies', {'name':'Test Agency','latitude':9,'longitude':76}, token)
        listing = ok(rentals, '/api/v1/rent/bikes', {'motorcycleId':str(uuid.uuid4()),'agencyId':agency['id'],
            'hasRentalPermission':True,'latitude':9,'longitude':76,'dailyPrice':1000,'make':'Test','model':'Bike','year':2025}, token)
        nearby = ok(rentals, '/api/v1/rent/bikes/nearby?lat=9&lon=76&radius=10000')
        assert any(item['id'] == listing['id'] for item in nearby), 'PostGIS search did not return the created listing'
        tomorrow = dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=2)
        booking = {'listingId':listing['id'],'startTime':tomorrow.isoformat(),'endTime':(tomorrow+dt.timedelta(days=1)).isoformat(),'pricingUnit':'DAILY'}
        book_after_lost_response(rentals, rider_token, rider['user']['id'], booking, 1000, query)
        assert request(rentals, '/api/v1/rent/bookings', booking, token, headers={'Idempotency-Key':str(uuid.uuid4())})[0] in (400,409)
        print('rentals: agency, listing, PostGIS nearby search, booking and conflict protection passed', flush=True)

        event_draft = {'title':'Render Test Meetup','description':'An integration test community event',
            'event_type':'MEETUP','start_at':tomorrow.isoformat(),'location_name':'Test location','latitude':9,'longitude':76,'capacity':5}
        publication_headers = {'Idempotency-Key': str(uuid.uuid4())}
        event = ok(events, '/api/v1/events', event_draft, token, headers=publication_headers)
        event_id = event['id']
        rsvp_after_lost_response(events, rider_token, rider['user']['id'], event_id, event_draft['capacity'], query)
        ok(events, f'/api/v1/events/{event_id}/bookmark', {}, rider_token)
        discovered = ok(events, '/api/v1/events?lat=9&lon=76')
        assert any(item['id'] == event_id for item in discovered['data']), 'PostGIS discovery did not return the created event'
        ok(events, f'/api/v1/events/{event_id}/rsvp', token=rider_token, method='DELETE')
        print('events: fresh migrations, create, PostGIS discovery, RSVP and bookmark passed', flush=True)

        docker('restart', prefix+'-events')
        # Docker can reassign a randomly published host port after restart.
        events = 'http://127.0.0.1:' + docker('port', prefix+'-events', '8080/tcp').split(':')[-1]
        deadline=time.monotonic()+60
        ready = False
        while time.monotonic()<deadline:
            try:
                if request(events, '/health/ready')[0]==200:
                    ready = True
                    break
            except OSError: pass
            time.sleep(1)
        assert ready, 'Events did not become ready after restart'
        assert ok(events, f'/api/v1/events/{event_id}')['id']==event_id
        replay = ok(events, '/api/v1/events', event_draft, token, headers=publication_headers)
        assert replay['id'] == event_id, 'Retry after restart published a duplicate event'
        print('events: restart preserved event data and publication keys', flush=True)
        deadline = time.monotonic() + 45
        pending = ''
        while time.monotonic() < deadline:
            pending = docker('exec', database, 'psql', '-U', 'test', '-d', 'render_test', '-Atc',
                'SELECT (SELECT count(*) FROM auth_schema.outbox_events WHERE published=false) '
                '+ (SELECT count(*) FROM rental_schema.outbox_events) '
                '+ (SELECT count(*) FROM rides_schema.ride_outbox) '
                '+ (SELECT count(*) FROM events_schema.event_outbox WHERE published_at IS NULL)')
            if pending == '0': break
            time.sleep(1)
        assert pending == '0', 'Kafka outboxes did not drain: '+pending
        print('Kafka: all four durable outboxes acknowledged delivery', flush=True)
        if args.hybrid:
            from hybrid_checks import verify
            # Invited but not accepted rider must not read private realtime data.
            verify(start, prefix, common, database, redis, rides, token, rider_token, ride_id, owner['user']['id'], query)
            if args.go_builds or args.go_images:
                verify_erasure(auth, rentals, token, rider, query)

        print(docker('stats','--no-stream','--format','{{.Name}}: {{.MemUsage}}',*[prefix+'-'+s for s in ['auth','rides','rentals','events']]), flush=True)
        print('PASS: four Render deployment images verified locally; provider TLS/inbox delivery still require live checks.', flush=True)
    except Exception:
        for name in containers:
            if name.endswith(('-auth','-rides','-rentals','-events','-kafka','-fixture','-chat','-gps','-realtime')):
                print(name, docker('inspect', '--format', '{{.State.Status}} exit={{.State.ExitCode}}', name), flush=True)
        raise
    finally:
        for name in reversed(containers):
            subprocess.run(['docker','rm','-fv',name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(['docker','network','rm',network], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


if __name__ == '__main__': main()
