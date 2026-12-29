#!/usr/bin/env python3
"""Run the tracking workload through isolated loopback Nginx, two realtime replicas and Redis."""
import argparse
import base64
from contextlib import ExitStack
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import platform
import secrets
import signal
import socket
import subprocess
import tempfile
import threading
import time
from urllib.request import urlopen
import uuid


def test_token(secret, user):
    def encode(data):
        return base64.urlsafe_b64encode(data).decode().rstrip('=')
    claims = json.dumps({'sub': user, 'exp': int(time.time()) + 3600}).encode()
    payload = encode(b'{"alg":"HS256","typ":"JWT"}') + '.' + encode(claims)
    return payload + '.' + encode(hmac.digest(secret.encode(), payload.encode(), hashlib.sha256))


def free_ports(count):
    with ExitStack() as stack:
        sockets = [stack.enter_context(socket.socket()) for _ in range(count)]
        for sock in sockets:
            sock.bind(('127.0.0.1', 0))
        return [sock.getsockname()[1] for sock in sockets]


def origin(port):
    return f'http://127.0.0.1:{port}'


def ready(url):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        try:
            with urlopen(url, timeout=1) as result:
                if result.status == 200:
                    return
        except OSError:
            time.sleep(.1)
    raise RuntimeError('fixture failed its readiness check')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', required=True, type=Path, help='current websocket-service Go executable')
    parser.add_argument('--cap-replicas', action='store_true',
                        help='run realtime in Linux Docker containers at 0.5 CPU / 512 MiB each')
    parser.add_argument('--in-flight', action='store_true',
                        help='stall one replica while a wave enters it, then terminate it')
    parser.add_argument('--single-attempt', action='store_true', help='disable upload retries for comparison')
    parser.add_argument('--authority', action='store_true',
                        help='exercise legacy clients through the new location authority')
    parser.add_argument('--web-reconnect', action='store_true',
                        help='use the current browser delay and require zero missed fixes during cutover')
    parser.add_argument('--riders', type=int, default=32)
    parser.add_argument('--window-ms', type=int, choices=range(21), default=0)
    parser.add_argument('--rounds', type=int, default=10)
    parser.add_argument('--interval-ms', type=int, default=1000)
    args = parser.parse_args()
    if not 2 <= args.riders <= 128:
        parser.error('choose 2–128 riders so one surviving replica can admit every stream')
    if args.rounds < 1 or args.interval_ms < 1:
        parser.error('rounds and interval must be positive')
    binary = args.binary.resolve(strict=True)
    root = Path(__file__).resolve().parents[2]
    with binary.open('rb') as executable:
        checksum = hashlib.file_digest(executable, 'sha256').hexdigest()
    print(json.dumps({'fixture': 'loopback Nginx / 2 realtime processes / Redis 7 / synthetic ride membership',
                      'revision': subprocess.check_output(['git', 'rev-parse', '--short', 'HEAD'], cwd=root, text=True).strip(),
                      'binary_sha256': checksum, 'window_ms': args.window_ms, 'in_flight_fault': args.in_flight,
                      'authority_requested': args.authority,
                      'host': platform.system() + ' ' + platform.machine(),
                      'host_logical_cpus_available': len(os.sched_getaffinity(0)),
                      'host_ram_bytes': os.sysconf('SC_PHYS_PAGES') * os.sysconf('SC_PAGE_SIZE'),
                      'replica_resource_limits': '0.5 CPU / 512 MiB each' if args.cap_replicas else 'no explicit per-process CPU or memory limit'}), flush=True)
    secret = secrets.token_hex(32)
    ride = str(uuid.uuid4())
    users = [str(uuid.uuid4()) for _ in range(args.riders)]
    riders = [{'user_id': user, 'token': test_token(secret, user)} for user in users]
    grants = {'Bearer ' + r['token'] for r in riders}

    class Membership(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_GET(self):
            if self.headers.get('Authorization') not in grants:
                self.send_error(401)
                return
            if self.path == f'/api/v1/rides/{ride}/membership':
                body = {'member': True, 'status': 'ACCEPTED'}
            elif self.path == f'/api/v1/rides/{ride}/tracking-members':
                body = users
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

    class Roster(ThreadingHTTPServer):
        request_queue_size = 128

    with ExitStack() as stack:
        temp = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix='rs-live-load-')))
        port_a, port_b, gateway = free_ports(3)
        membership = stack.enter_context(Roster(('127.0.0.1', 0), Membership))
        threading.Thread(target=membership.serve_forever, daemon=True).start()
        stack.callback(membership.shutdown)

        redis_id = subprocess.check_output(
            ['docker', 'run', '--rm', '-d', '-p', '127.0.0.1::6379', 'redis:7-alpine'],
            text=True).strip()
        stack.callback(subprocess.run, ['docker', 'stop', redis_id], stdout=subprocess.DEVNULL, check=False)
        redis_host = subprocess.check_output(['docker', 'port', redis_id, '6379/tcp'], text=True).strip()
        env = {'PATH': os.environ['PATH'], 'BIND_ADDRESS': '127.0.0.1', 'TELEMETRY_MODE': 'redis',
               'WS_MAX_STREAMS_PER_RIDE': '128', 'WS_FANOUT_WINDOW_MS': str(args.window_ms),
               'REDIS_URL': 'redis://' + redis_host, 'JWT_SECRET': secret,
               'RIDE_SERVICE_URL': origin(membership.server_port)}

        if args.authority:
            env['REALTIME_AUTHORITY_ENABLED'] = 'true'

        def start(command, **options):
            process = subprocess.Popen(command, **options)
            def stop():
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()
            stack.callback(stop)
            return process

        def replica(port):
            replica_env = {**env, 'PORT': str(port)}
            if args.cap_replicas:
                # Both service listeners bind to loopback. Host networking lets the
                # containers reach the same local Redis and roster as the native run.
                flags = [part for name in replica_env if name != 'PATH' for part in ('--env', name)]
                container = subprocess.check_output([
                    'docker', 'run', '--rm', '-d', '--network', 'host', '--cpus', '0.5',
                    '--memory', '512m', '--memory-swap', '512m', '--read-only', '--user', '65534:65534',
                    '--mount', f'type=bind,source={binary},target=/realtime,readonly', *flags,
                    'ubuntu:24.04', '/realtime'], env={**os.environ, **replica_env}, text=True).strip()
                live = True
                def stop_container(abrupt=False):
                    nonlocal live
                    if live:
                        subprocess.run(['docker', 'kill' if abrupt else 'stop', container],
                                       stdout=subprocess.DEVNULL, check=True)
                        live = False
                stack.callback(stop_container)
                def interrupt():
                    stop_container(abrupt=True)
                def stall():
                    subprocess.run(['docker', 'kill', '--signal=STOP', container], stdout=subprocess.DEVNULL, check=True)
            else:
                process = start([str(binary)], env=replica_env, cwd=temp,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                def interrupt():
                    process.kill()
                    process.wait(timeout=5)
                def stall():
                    process.send_signal(signal.SIGSTOP)
            ready(origin(port) + '/health/ready')
            return stall, interrupt

        stall_first, interrupt_first = replica(port_a)
        replica(port_b)
        nginx = temp / 'nginx.conf'
        nginx.write_text(f"""
worker_processes 1;
pid {temp}/nginx.pid;
error_log {temp}/error.log;
events {{ worker_connections 2048; }}
http {{
    access_log off;
    client_body_temp_path {temp}/client;
    proxy_temp_path {temp}/proxy;
    fastcgi_temp_path {temp}/fastcgi;
    uwsgi_temp_path {temp}/uwsgi;
    scgi_temp_path {temp}/scgi;
    upstream realtime {{
        server 127.0.0.1:{port_a} fail_timeout=1s;
        server 127.0.0.1:{port_b} fail_timeout=1s;
    }}
    server {{
        listen 127.0.0.1:{gateway};
        location / {{
            proxy_http_version 1.1;
            proxy_buffering off;
            proxy_pass http://realtime;
        }}
    }}
}}
""")
        start(['nginx', '-e', str(temp / 'error.log'), '-p', str(temp), '-c', str(nginx), '-g', 'daemon off;'])
        ready(origin(gateway) + '/health/ready')
        cmd = ['node', str(root / 'tests/load/websocket-load.js'), '--origin', origin(gateway),
               '--expect-reconnect', '--rounds', str(args.rounds), '--interval-ms', str(args.interval_ms)]
        if args.single_attempt:
            cmd.append('--single-attempt')
        if args.web_reconnect:
            cmd.extend(['--web-reconnect', '--max-cutover-loss-pct', '0', '--max-p95-ms', '500',
                        '--timeout-ms', '5000'])
        armed = temp / 'fault-armed'
        if args.in_flight:
            cmd.extend(['--fault-ready-file', str(armed)])
        client = start(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        client.stdin.write(json.dumps({'ride_id': ride, 'riders': riders}))
        client.stdin.close()
        restored = False
        for line in client.stdout:
            print(line.rstrip(), flush=True)
            phase = json.loads(line)['phase']
            if phase == 'awaiting_instance_restart':
                if args.in_flight:
                    # Keep sockets open while the load driver sends its cutover wave.
                    stall_first()
                    armed.touch()
                    time.sleep(.4)
                interrupt_first()
            elif phase == 'after_reconnect':
                replica(port_a)
                restored = True
        return client.wait() or int(not restored)


if __name__ == '__main__':
    raise SystemExit(main())
