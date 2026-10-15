"""Exercise real auth/ride/chat/realtime/GPS images with the shared Valkey contract."""
import datetime as dt
import json
from concurrent.futures import ThreadPoolExecutor
import time
import urllib.request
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

    loc = {'ride_id': ride_id, 'user_id': user_id, 'latitude': 9.1, 'longitude': 76.1,
           'speed_kmh': 20, 'timestamp': dt.datetime.now(dt.timezone.utc).isoformat()}
    # GPS has never started: success must already mean shared state is persisted.
    result = ok(realtime, '/api/v1/ws/broadcast', loc, token)
    assert result['gps_persisted'] and not result['telemetry_queued'], result
    gps = start('gps', 'ridersync-render-gps:test', {**env,
                'PORT': '9999', 'X_ZOHO_CATALYST_LISTEN_PORT': '8080'}, public=True, limited=True)
    healthy(gps)
    positions_path = '/api/v1/gps/ride/'+ride_id
    assert ok(gps, positions_path, token=token)['riders'][0]['latitude'] == 9.1
    assert request(gps, positions_path)[0] == 401
    assert request(gps, positions_path, token=outsider_token)[0] == 403
    assert request(realtime, '/api/v1/ws/locations?ride_id='+ride_id, token=outsider_token)[0] == 403
    assert request(chat, '/api/v1/chat/messages?ride_id='+ride_id, token=outsider_token)[0] == 403

    # Sleep/restart is harmless: the read service does not own consumption or state.
    docker('stop', prefix+'-gps')
    loc.update(latitude=9.2, timestamp=dt.datetime.now(dt.timezone.utc).isoformat())
    ok(realtime, '/api/v1/ws/broadcast', loc, token)
    docker('start', prefix+'-gps'); gps = base('gps'); healthy(gps)
    assert ok(gps, positions_path, token=token)['riders'][0]['latitude'] == 9.2
    docker('restart', prefix+'-realtime'); realtime = base('realtime'); healthy(realtime)
    assert ok(realtime, '/api/v1/ws/locations?ride_id='+ride_id, token=token)[0]['latitude'] == 9.2

    streams = []
    try:
        for _ in range(2):
            req = urllib.request.Request(realtime+'/ws/tracking?ride_id='+ride_id,
                                         headers={'Authorization':'Bearer '+token})
            streams.append(urllib.request.urlopen(req, timeout=20))
        for stream in streams:
            assert json.loads(stream.readline().decode()[6:])['latitude'] == 9.2
            stream.readline()
        loc.update(latitude=9.3, timestamp=dt.datetime.now(dt.timezone.utc).isoformat())
        ok(realtime, '/api/v1/ws/broadcast', loc, token)
        for stream in streams:
            assert json.loads(stream.readline().decode()[6:])['latitude'] == 9.3
    finally:
        for stream in streams:
            stream.close()

    loc.update(speed_kmh=-1, timestamp=dt.datetime.now(dt.timezone.utc).isoformat())
    ok(realtime, '/api/v1/ws/broadcast', loc, token)
    assert ok(gps, positions_path, token=token)['count'] == 0, 'Stopped sharing leaked through GPS'
    docker('pause', redis)
    try:
        started = time.monotonic()
        assert request(realtime, '/api/v1/ws/broadcast', loc, token)[0] == 503
        assert request(gps, positions_path, token=token)[0] == 503
        assert time.monotonic()-started < 15, 'Storage failures exceeded request budget'
    finally:
        docker('unpause', redis)
    healthy(gps); healthy(realtime)
    loc.update(speed_kmh=20, timestamp=dt.datetime.now(dt.timezone.utc).isoformat())
    ok(realtime, '/api/v1/ws/broadcast', loc, token)
    assert ok(gps, positions_path, token=token)['count'] == 1
    # Bounded concurrency regression, not a cloud capacity claim.
    def read_position(_):
        started = time.monotonic()
        assert ok(gps, positions_path, token=token)['count'] == 1
        return time.monotonic()-started
    with ThreadPoolExecutor(max_workers=10) as workers:
        latencies = sorted(workers.map(read_position, range(100)))
    print(f'GPS concurrency regression: 100 reads / 10 workers, local p95={latencies[94]:.3f}s', flush=True)
    print('PASS: hybrid actual JWT/membership, durable chat, two SSE viewers, GPS sleeping/restart, stop sharing, Valkey outage and recovery', flush=True)
