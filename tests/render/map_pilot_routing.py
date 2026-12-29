"""Exercise the Compose gateway, Render template and hybrid web router with a disposable ride upstream."""

from contextlib import ExitStack
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import urllib.request
import uuid

from smoke import ROOT, docker, request


RIDE_ID = '00000000-0000-4000-8000-000000000001'
BASE = f'/api/v1/rides/{RIDE_ID}'
CASES = [
    (BASE, None),
    (f'{BASE}/participants', None),
    (f'{BASE}/leadership', None),
    (f'{BASE}/map', None),
    (f'{BASE}/participant-names', None),
    *[('/api/v1/rides/graphql', {'operationName': name, 'variables': {'rideId': RIDE_ID}})
      for name in ('RideMap', 'RollCallNames')],
]

FIXTURE = '''
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json, ssl, threading

class Ride(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        data = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        result = {'method': self.command, 'path': self.path,
                  'body': json.loads(data) if data else None,
                  'authorized': self.headers.get('Authorization') == 'Bearer synthetic'}
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(json.dumps(result).encode())
    do_POST = do_GET

http = ThreadingHTTPServer(('', 8082), Ride)
threading.Thread(target=http.serve_forever, daemon=True).start()
tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
tls.load_cert_chain('/tls/cert.pem', '/tls/key.pem')
secure = ThreadingHTTPServer(('', 8443), Ride)
secure.socket = tls.wrap_socket(secure.socket, server_side=True)
secure.serve_forever()
'''


def verify(origin, label):
    for path, body in CASES:
        status, reply = request(origin, path, body, token='synthetic')
        expected = dict(method='POST' if body else 'GET', path=path, body=body, authorized=True)
        if status != 200 or reply != expected:
            raise AssertionError(f'{label} {path}: unexpected status or upstream response ({status})')
    print(f'{label}: {len(CASES)} requests reached the ride upstream with method, path, body and bearer intact.')


def main():
    network = f'ride-map-routing-{uuid.uuid4().hex[:12]}'
    gateway = ROOT / 'gateway'
    compose_conf = gateway / 'nginx.conf'
    with tempfile.TemporaryDirectory() as temp, ExitStack() as resources:
        directory = Path(temp)
        cert = directory / 'cert.pem'
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                        '-subj', '/CN=ride-service', '-addext', 'subjectAltName=DNS:ride-service',
                        '-keyout', str(directory / 'key.pem'), '-out', str(cert)],
                       check=True, capture_output=True)
        docker('network', 'create', network)
        resources.callback(docker, 'network', 'rm', network)

        def start(name, port, options, image, *command):
            container = docker('run', '-d', '--name', f'{network}-{name}', '--network', network,
                               '--publish', f'127.0.0.1::{port}', *options, image, *command)
            resources.callback(docker, 'rm', '-f', container)
            address = docker('port', container, f'{port}/tcp')
            return 'http://' + address

        aliases = re.findall(r'server ([a-z-]+-service):\d+', compose_conf.read_text())
        fixture = start('fixture', 8082,
                        [arg for alias in aliases for arg in ('--network-alias', alias)]
                        + ['-v', f'{directory}:/tls:ro,z'], 'python:3.11-alpine', 'python', '-c', FIXTURE)
        compose = start('compose', 80, ['--network-alias', 'gateway',
                        '-v', f'{compose_conf}:/etc/nginx/nginx.conf:ro'], 'nginx:1.28-alpine')
        web_config = ROOT / 'frontend/nginx.conf'
        web = start('web', 80, ['-v', f'{web_config}:/etc/nginx/conf.d/default.conf:ro'], 'nginx:alpine')

        # Mount the current template and entrypoint script, including its image-build execute bit.
        entrypoint = directory / '15-ridersync-config.sh'
        shutil.copy(gateway / 'docker-entrypoint.d' / entrypoint.name, entrypoint)
        entrypoint.chmod(0o755)
        urls = [f'{key}_URL=https://ride-service:8444' for key in ('AUTH', 'RENTAL', 'EVENT', 'GPS', 'REALTIME', 'CHAT')]
        env = urls + ['RIDE_URL=https://ride-service:8443', 'PORT=8080', 'CORS_ORIGINS=https://frontend.example',
                      'PROXY_READ_TIMEOUT=10s',
                      'NGINX_ENVSUBST_FILTER=^(PORT|AUTH_URL|RIDE_URL|RENTAL_URL|EVENT_URL|GPS_URL|REALTIME_URL|CHAT_URL|DNS_RESOLVER|PROXY_READ_TIMEOUT)$']
        mounts = [(gateway / 'nginx.render.conf', '/etc/nginx/nginx.conf'),
                  (gateway / 'templates/default.conf.template', '/etc/nginx/templates/default.conf.template'),
                  (entrypoint, '/docker-entrypoint.d/15-ridersync-config.sh'), (cert, '/etc/ssl/certs/ca-certificates.crt')]
        hosted = start('render', 8080, [arg for value in env for arg in ('-e', value)]
                       + [arg for source, dest in mounts for arg in ('-v', f'{source}:{dest}:ro')],
                       'nginx:1.28-alpine')
        for _ in range(50):
            try:
                if request(hosted, '/health')[0] == 200 and request(fixture, BASE)[0] == 200:
                    break
            except OSError:
                pass
            time.sleep(.1)
        else:
            raise RuntimeError('The local Render gateway or the ride fixture did not become ready.')
        # The core profile intentionally has no live upstream. Exercise both proxies.
        canary = 'synthetic-tracking-log-canary'
        for path in ('/ws/tracking', '/api/v1/ws/ingest'):
            assert request(web, path + '?token=' + canary)[0] == 502
        for proxy in ('web', 'compose'):
            logs = subprocess.check_output(['docker', 'logs', f'{network}-{proxy}'],
                                           stderr=subprocess.STDOUT, text=True)
            assert canary not in logs, f'{proxy} logged the tracking query'

        verify(compose, 'Compose Nginx')
        verify(hosted, 'Render gateway over verified TLS')
        preflight = urllib.request.Request(hosted + '/api/v1/rides/graphql', method='OPTIONS', headers={
            'Origin': 'https://frontend.example', 'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'authorization,content-type',
        })
        with urllib.request.urlopen(preflight, timeout=5) as response:
            assert response.status == 204
            assert response.headers['Access-Control-Allow-Origin'] == 'https://frontend.example'
            assert 'POST' in response.headers['Access-Control-Allow-Methods'].split(', ')
            allowed = {h.strip().lower() for h in response.headers['Access-Control-Allow-Headers'].split(',')}
            assert {'authorization', 'content-type'} <= allowed

        # Hybrid web uses the split service origin directly. Exercise the actual resolver.
        paths = [path.removeprefix('/api/v1') for path, _ in CASES]
        resolved = subprocess.check_output(['node', '--input-type=module', '-e', '''
import {createApiRouter} from './src/apiRouting.js';
const resolve = createApiRouter({VITE_RIDE_API_URL: process.argv[1]});
console.log(JSON.stringify(JSON.parse(process.argv[2]).map(resolve)));
''', fixture, json.dumps(paths)], cwd=ROOT / 'frontend', text=True)
        for (path, _), route in zip(CASES, json.loads(resolved), strict=True):
            assert route == {'url': fixture + path, 'split': True}
        verify(fixture, 'Hybrid web direct ride origin')


if __name__ == '__main__':
    main()
