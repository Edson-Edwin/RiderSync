"""Exercise real auth/ride/chat/realtime/GPS images with the shared Valkey contract."""
import datetime as dt
import base64
import json
from concurrent.futures import ThreadPoolExecutor
import time
import urllib.request
import uuid
from smoke import docker, ok, request


def verify(start, prefix, common, database, redis, rides, token, outsider_token, ride_id, user_id):
    env = {**common, 'REDIS_URL': f'redis://{redis}:6379',
           'RIDE_SERVICE_URL': f'http://{prefix}-rides:8080', 'TELEMETRY_MODE': 'redis'}
    # No Kafka configuration allowed in either tracking service in this mode.
    env = {k: v for k, v in env.items() if not k.startswith('KAFKA_')}
    chat = start('chat', 'ridersync-render-chat:test', {**env,
                 'DB_URL': f'postgres://test:test@{database}:5432/render_test?sslmode=disable'}, public=True, limited=True)
    realtime = start('realtime', 'ridersync-render-realtime:test', env, public=True, limited=True)

    def healthy(base):
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            try:
                if request(base, '/health/ready')[0] == 200:
                    return
            except OSError:
                pass
            time.sleep(1)
        raise AssertionError('Service never became ready')

    def base(name):
        return 'http://127.0.0.1:' + docker('port', prefix+'-'+name, '8080/tcp').split(':')[-1]

    healthy(chat); healthy(realtime)
    body = {'ride_id': ride_id, 'content': 'Persistent hybrid chat'}
    headers = {'Idempotency-Key': 'hybrid-message'}
    first = ok(chat, '/api/v1/chat/messages', body, token, headers=headers)
    assert ok(chat, '/api/v1/chat/messages', body, token, headers=headers)['id'] == first['id']
    assert request(chat, '/api/v1/chat/messages', {**body, 'content': 'changed'}, token, headers=headers)[0] == 409
    docker('restart', prefix+'-chat'); chat = base('chat'); healthy(chat)
    assert ok(chat, '/api/v1/chat/messages?ride_id='+ride_id, token=token)['messages'][0]['id'] == first['id']

    tracking_ride = ok(rides, '/api/v1/rides', {
        'title': 'Hybrid tracking ride', 'privacy': 'PRIVATE', 'departure_mode': 'IMMEDIATE',
        'waypoints': [{'sequence_order': 0, 'latitude': 9, 'longitude': 76},
                      {'sequence_order': 1, 'latitude': 9.01, 'longitude': 76.01}],
    }, token)
    tracking_ride_id = tracking_ride['id']
    sharing = '/api/v1/rides/' + tracking_ride_id + '/group-sharing'
    publish_path = '/api/v1/ws/broadcast'
    ok(rides, f'/api/v1/rides/{tracking_ride_id}/start', {}, token)

    def consent():
        return ok(rides, sharing, {'request_id': str(uuid.uuid4()), 'duration_minutes': 60}, token)['grant_id']

    loc = {'ride_id': tracking_ride_id, 'user_id': user_id, 'latitude': 9.1, 'longitude': 76.1,
           'speed_kmh': 20, 'timestamp': dt.datetime.now(dt.timezone.utc).isoformat()}
    # GPS has never started: success must already mean shared state is persisted.
    assert request(realtime, publish_path, loc, token)[0] == 403
    grant = consent()
    headers = {'X-Ride-Sharing-Grant': grant}
    result = ok(realtime, publish_path, loc, token, headers=headers)
    assert result['gps_persisted'] and not result['telemetry_queued'], result
    gps = start('gps', 'ridersync-render-gps:test', {**env,
                'PORT': '9999', 'X_ZOHO_CATALYST_LISTEN_PORT': '8080'}, public=True, limited=True)
    healthy(gps)
    positions_path = '/api/v1/gps/ride/'+tracking_ride_id
    assert ok(gps, positions_path, token=token)['riders'][0]['latitude'] == 9.1
    assert request(gps, positions_path)[0] == 401
    assert request(gps, positions_path, token=outsider_token)[0] == 403
    assert request(realtime, '/api/v1/ws/locations?ride_id='+tracking_ride_id, token=outsider_token)[0] == 403
    assert request(chat, '/api/v1/chat/messages?ride_id='+ride_id, token=outsider_token)[0] == 403

    # Sleep/restart is harmless: the read service does not own consumption or state.
    docker('stop', prefix+'-gps')
    loc.update(latitude=9.2, timestamp=dt.datetime.now(dt.timezone.utc).isoformat())
    ok(realtime, publish_path, loc, token, headers=headers)
    docker('start', prefix+'-gps'); gps = base('gps'); healthy(gps)
    assert ok(gps, positions_path, token=token)['riders'][0]['latitude'] == 9.2
    docker('restart', prefix+'-realtime'); realtime = base('realtime'); healthy(realtime)
    assert ok(realtime, '/api/v1/ws/locations?ride_id='+tracking_ride_id, token=token)[0]['latitude'] == 9.2

    streams = []
    try:
        for _ in range(2):
            req = urllib.request.Request(realtime+'/ws/tracking?ride_id='+tracking_ride_id,
                                         headers={'Authorization':'Bearer '+token})
            streams.append(urllib.request.urlopen(req, timeout=20))
        for stream in streams:
            assert json.loads(stream.readline().decode()[6:])['latitude'] == 9.2
            stream.readline()
        loc.update(latitude=9.3, timestamp=dt.datetime.now(dt.timezone.utc).isoformat())
        ok(realtime, publish_path, loc, token, headers=headers)
        for stream in streams:
            assert json.loads(stream.readline().decode()[6:])['latitude'] == 9.3
    finally:
        for stream in streams:
            stream.close()

    ok(rides, f'{sharing}/{grant}', token=token, method='DELETE')
    assert request(realtime, publish_path, loc, token, headers=headers)[0] == 403
    loc.update(speed_kmh=-1, timestamp=dt.datetime.now(dt.timezone.utc).isoformat())
    ok(realtime, publish_path, loc, token)
    assert ok(gps, positions_path, token=token)['count'] == 0, 'Stopped sharing leaked through GPS'
    docker('pause', redis)
    try:
        started = time.monotonic()
        assert request(realtime, publish_path, loc, token)[0] == 503
        assert request(gps, positions_path, token=token)[0] == 503
        assert time.monotonic()-started < 15, 'Storage failures exceeded request budget'
    finally:
        docker('unpause', redis)
    healthy(gps); healthy(realtime)
    loc.update(speed_kmh=20, timestamp=dt.datetime.now(dt.timezone.utc).isoformat())
    ok(realtime, publish_path, loc, token, headers={'X-Ride-Sharing-Grant': consent()})
    assert ok(gps, positions_path, token=token)['count'] == 1
    # Bounded concurrency regression, not a cloud capacity claim.
    def read_position(_):
        started = time.monotonic()
        assert ok(gps, positions_path, token=token)['count'] == 1
        return time.monotonic()-started
    with ThreadPoolExecutor(max_workers=10) as workers:
        latencies = sorted(workers.map(read_position, range(100)))
    print(f'GPS concurrency regression: 100 reads / 10 workers, local p95={latencies[94]:.3f}s', flush=True)

    # The previously invited rider accepts, then uses the real group-chat API.
    payload = outsider_token.split('.')[1]
    friend_id = json.loads(base64.urlsafe_b64decode(payload + '=' * (-len(payload) % 4)))['sub']
    ok(rides, f'/api/v1/rides/{ride_id}/participants/{friend_id}/accept', {}, outsider_token)
    sent = ok(chat, '/api/v1/chat/messages', {**body, 'content': 'Welcome to the group'}, token,
              headers={'Idempotency-Key': 'group-chat-message'})
    assert sent['recipient_count'] == 1 and sent['delivered_count'] == sent['read_count'] == 0, sent
    assert sent['sender_id'] == user_id and sent['sender_name'], sent
    inbox = ok(chat, '/api/v1/chat/inbox?page=0', token=outsider_token)
    assert sent['id'] in [m['id'] for m in inbox['messages']], inbox
    receipts = {'ride_id': ride_id, 'message_ids': [sent['id']], 'state': 'delivered'}
    ok(chat, '/api/v1/chat/receipts', receipts, outsider_token)
    status_path = f'/api/v1/chat/receipts?ride_id={ride_id}&message_id={sent["id"]}'
    assert ok(chat, status_path, token=token)[0]['delivered_count'] == 1
    assert ok(chat, status_path, token=token)[0]['read_count'] == 0
    ok(chat, '/api/v1/chat/receipts', {**receipts, 'state': 'read'}, outsider_token)
    assert ok(chat, status_path, token=token)[0]['read_count'] == 1
    # An authenticated SSE connection sees committed messages; no JWT in URLs.
    req = urllib.request.Request(chat+f'/api/v1/chat/events?ride_id={ride_id}',
                                 headers={'Authorization': 'Bearer '+outsider_token})
    with urllib.request.urlopen(req, timeout=10) as stream:
        assert stream.readline().decode().strip() == 'event: ready'
        stream.readline(); stream.readline()
        arrived = ok(chat, '/api/v1/chat/messages', {**body, 'content': 'New messages survive clear'}, token,
                     headers={'Idempotency-Key': 'after-clear-dialog-opened'})
        assert stream.readline().decode().strip() == 'event: update'
    ok(chat, '/api/v1/chat/clear', {'ride_id': ride_id, 'through_sequence': sent['sequence']}, outsider_token)
    friend_history = ok(chat, '/api/v1/chat/messages?ride_id='+ride_id, token=outsider_token)
    assert [m['id'] for m in friend_history['messages']] == [arrived['id']], friend_history
    assert len(ok(chat, '/api/v1/chat/messages?ride_id='+ride_id, token=token)['messages']) == 3
    docker('restart', prefix+'-chat'); chat = base('chat'); healthy(chat)
    assert ok(chat, status_path, token=token)[0]['read_count'] == 1
    assert ok(chat, '/api/v1/chat/messages?ride_id='+ride_id, token=outsider_token)['cleared_through'] == sent['sequence']
    print('PASS: accepted ride group chat, sender identity, delivered/read receipts, authenticated SSE, personal clearing and restart durability', flush=True)
    print('PASS: hybrid actual JWT/membership, durable chat, two SSE viewers, GPS sleeping/restart, stop sharing, Valkey outage and recovery', flush=True)
