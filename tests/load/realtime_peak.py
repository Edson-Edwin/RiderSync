"""Run fixed-rate tracking against disposable Linux loopback processes and Redis."""
import argparse
from contextlib import ExitStack
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import threading
import time
import uuid

from realtime_failover import free_ports, origin, ready, test_token


def assignment(index, replicas, first_percent, losses=1, total=0):
    """Return a replica index and the interrupted viewer's fallback index."""
    if first_percent is None:
        row, primary = divmod(index, replicas)
        if primary >= losses or losses >= replicas:
            return primary, None
        # Move only displaced streams. Start after the extra viewers already
        # on the first survivors so their final loads differ by at most one.
        offset = max(0, total % replicas - losses)
        return primary, losses + (row * losses + primary + offset) % (replicas - losses)
    before = index * first_percent // 100
    if (index + 1) * first_percent // 100 != before:
        offset = total - total * first_percent // 100
        return 0, 1 + (before + offset) % (replicas - 1)
    return 1 + (index - before) % (replicas - 1), None


def placement(riders, ports, after=False):
    """Expected stream count per replica and maximum for any one ride."""
    grouped = {port: {} for port in ports}
    for r in riders:
        port = r.get('Alternate', r['Port']) if after else r['Port']
        grouped[port][r['Ride']] = grouped[port].get(r['Ride'], 0) + 1
    counts = [sum(rides.values()) for rides in grouped.values()]
    return counts, max(max(rides.values(), default=0) for rides in grouped.values())


def route_streams(riders, ports, overlap_percent, first_percent, losses):
    """Assign extra subscriptions without creating users or extra publishers."""
    overlap = [dict(Index=i, Ride=r['Ride']) for i, r in enumerate(riders)
               if i % 100 < overlap_percent]
    streams = riders + overlap
    for i, stream in enumerate(streams):
        primary, alternate = assignment(i, len(ports), first_percent, losses, len(streams))
        stream['Port'] = ports[primary]
        if losses and alternate is not None:
            stream['Alternate'] = ports[alternate]
    return overlap


def redis_activity(container):
    # Only counts from our fresh disposable Redis instance. Commands inside
    # scripts are included, so the counts do not represent network trips.
    stats = subprocess.check_output(
        ['docker', 'exec', container, 'redis-cli', 'INFO', 'commandstats'], text=True)
    return {line.split(':', 1)[0].removeprefix('cmdstat_'): int(line.split('calls=')[1].split(',')[0])
            for line in stats.splitlines() if line.startswith('cmdstat_')}


def sample(servers):
    ticks = pages = 0
    for pid in servers:
        # Strip the parenthesized command before indexing fields 14, 15, 24.
        fields = Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()
        ticks += int(fields[11]) + int(fields[12])
        pages += int(fields[21])
    return ticks / os.sysconf('SC_CLK_TCK'), pages * os.sysconf('SC_PAGE_SIZE') / 2**20


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', type=Path, required=True)
    parser.add_argument('--driver', type=Path, required=True)
    parser.add_argument('--rides', type=int, choices=range(1, 11), default=10)
    parser.add_argument('--replicas', type=int, choices=range(1, 13), default=6)
    parser.add_argument('--rounds', type=int, default=20)
    parser.add_argument('--cap-replicas', action='store_true',
                        help='Linux Docker, 0.5 CPU and 512 MiB per realtime process')
    parser.add_argument('--go-gc', type=int, choices=(60, 100), default=100,
                        help='Go GC target percentage, matching either hosted or benchmark settings')
    parser.add_argument('--procs', type=int, choices=(1, 2), default=2,
                        help='Go scheduler parallelism per replica, keeping the CPU ceiling unchanged')
    parser.add_argument('--window-ms', type=int, choices=range(21), default=0)
    parser.add_argument('--batch', action='store_true',
                        help='request batch=2 compact tuples and accept legacy single objects')
    parser.add_argument('--authority', action='store_true',
                        help='enable the realtime authority on disposable replicas')
    parser.add_argument('--overlap-percent', type=int, default=0,
                        help='percentage of riders opening a second stream for the full run')
    parser.add_argument('--fail-after', type=int, default=0,
                        help='stall then kill disposable replicas this many seconds into the run')
    parser.add_argument('--fail-replicas', type=int, default=1,
                        help='how many colocated replicas to lose at once (requires --fail-after)')
    parser.add_argument('--first-percent', type=int, help='assign this fraction of each ride to replica one')
    args = parser.parse_args()
    if not 1 <= args.rounds <= 1800:
        parser.error('select 1 to 1800 rounds')
    if not 0 <= args.overlap_percent <= 100:
        parser.error('overlap percentage must be between 0 and 100')
    if args.first_percent is not None and (args.replicas < 2 or not 1 <= args.first_percent <= 99):
        parser.error('skew requires at least two replicas and a percentage between 1 and 99')
    if args.fail_replicas != 1 and (not args.fail_after or not 1 < args.fail_replicas < args.replicas
                                    or args.first_percent is not None):
        parser.error('multiple losses require --fail-after, a survivor and no --first-percent')
    if args.fail_after and (not args.cap_replicas or args.replicas < 2 or
                            not 2 <= args.fail_after <= args.rounds - 7):
        parser.error('failure requires two or more capped replicas, 2s warmup and 7s recovery')
    binary = args.binary.resolve(strict=True)
    driver = args.driver.resolve(strict=True)
    secret = secrets.token_hex(32)
    ports = free_ports(args.replicas)
    riders, grants, rosters = [], {}, {}
    for _ in range(args.rides):
        ride = str(uuid.uuid4())
        ids = []
        for _ in range(100):
            user = str(uuid.uuid4())
            ids.append(user)
            token = test_token(secret, user)
            grants['Bearer ' + token] = f'/api/v1/rides/{ride}/membership'
            riders.append(dict(User=user, Token=token, Ride=ride))

        rosters[f'/api/v1/rides/{ride}/tracking-members'] = json.dumps(ids).encode()

    overlap = route_streams(riders, ports, args.overlap_percent, args.first_percent,
                            args.fail_replicas if args.fail_after else 0)
    streams = riders + overlap
    counts, largest_ride = placement(streams, ports)
    if args.fail_after:
        final, final_ride = placement(streams, ports, after=True)
        survivors = final[args.fail_replicas:]
        if max(survivors) - min(survivors) > 1:
            parser.error('unbalanced survivor placement')
        if max(survivors) > 256 or final_ride > 128:
            parser.error('survivor placement exceeds hard instance or ride stream limits')

    class Membership(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def log_message(self, *_):
            pass

        def do_GET(self):
            path = grants.get(self.headers.get('Authorization'))
            if not path or self.path not in (path, path.replace('/membership', '/tracking-members')):
                return self.send_error(403)
            body = b'{"member":true,"status":"ACCEPTED"}'
            body = rosters.get(self.path, body)
            self.send_response(200)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    class Roster(ThreadingHTTPServer):
        request_queue_size = 256

    def stop(process):
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()

    with ExitStack() as stack:
        temp = stack.enter_context(tempfile.TemporaryDirectory(prefix='rs-peak-'))
        membership = stack.enter_context(Roster(('127.0.0.1', 0), Membership))
        threading.Thread(target=membership.serve_forever, daemon=True).start()
        stack.callback(membership.shutdown)
        container = subprocess.check_output(
            ['docker', 'run', '--rm', '-d', '-p', '127.0.0.1::6379', 'redis:7-alpine'], text=True).strip()
        stack.callback(subprocess.run, ['docker', 'stop', container], check=True, stdout=subprocess.DEVNULL)
        redis_host = subprocess.check_output(['docker', 'port', container, '6379/tcp'], text=True).strip()
        servers, instances = [], []

        def cleanup(instance):
            if instance in instances:
                subprocess.run(['docker', 'stop', instance], stdout=subprocess.DEVNULL, check=True)

        for port in ports:
            env = dict(BIND_ADDRESS='127.0.0.1', PORT=str(port), GOMAXPROCS=str(args.procs),
                       GOGC=str(args.go_gc),
                       WS_FANOUT_WINDOW_MS=str(args.window_ms),
                       TELEMETRY_MODE='redis', WS_MAX_STREAMS_PER_RIDE='128',
                       JWT_SECRET=secret, RIDE_SERVICE_URL=origin(membership.server_port),
                       REDIS_URL='redis://' + redis_host)
            if args.authority:
                env['REALTIME_AUTHORITY_ENABLED'] = 'true'
            if args.cap_replicas:
                flags = [part for key in env for part in ('--env', key)]
                instance = subprocess.check_output([
                    'docker', 'run', '--rm', '-d', '--network', 'host', '--cpus', '0.5',
                    '--memory', '512m', '--memory-swap', '512m', '--read-only', '--user', '65534:65534',
                    '--mount', f'type=bind,source={binary},target=/realtime,readonly', *flags,
                    'ubuntu:24.04', '/realtime'], env={**os.environ, **env}, text=True).strip()
                instances.append(instance)
                stack.callback(cleanup, instance)
                pid = int(subprocess.check_output(['docker', 'inspect', '--format',
                                                   '{{.State.Pid}}', instance]))
                if Path(f'/proc/{pid}/comm').read_text().strip() != 'realtime':
                    raise RuntimeError('need a local Linux Docker engine in the same PID namespace')
            else:
                process = subprocess.Popen([binary], cwd=temp, env=env,
                                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                stack.callback(stop, process)
                pid = process.pid
            ready(origin(port) + '/health/ready')
            servers.append(pid)
        load = subprocess.Popen([driver], cwd=temp, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        stack.callback(stop, load)
        json.dump(dict(Riders=riders, Rounds=args.rounds, Size=100, FailAfter=args.fail_after,
                       Batch=args.batch, Overlap=overlap, Authority=args.authority), load.stdin)
        load.stdin.close()
        admission = load.stdout.readline().split()
        if admission[:1] != ['READY']:
            raise RuntimeError('stream admission failed')
        start = time.monotonic()
        fault_at = start + (int(admission[1]) - time.time_ns()) / 1e9 + args.fail_after if args.fail_after else None
        dead_cpu = 0
        fault = {}
        first, rss = sample(servers)
        memory = [rss]
        minute_samples = []
        while time.monotonic() - start < args.rounds + .2:
            if fault_at and time.monotonic() + .2 >= fault_at:
                time.sleep(max(0, fault_at - time.monotonic()))
                victims = instances[:args.fail_replicas]
                subprocess.run(['docker', 'kill', '--signal=STOP', *victims],
                               stdout=subprocess.DEVNULL, check=True)
                fault['stop_ack_ms'] = round(1000 * (time.monotonic() - fault_at), 1)
                dead_cpu, _ = sample(servers[:args.fail_replicas])
                del servers[:args.fail_replicas]
                time.sleep(.4)
                subprocess.run(['docker', 'kill', *victims], stdout=subprocess.DEVNULL, check=True)
                del instances[:args.fail_replicas]
                fault['kill_ack_ms'] = round(1000 * (time.monotonic() - fault_at), 1)
                fault_at = None
            else:
                time.sleep(.2)
            last, rss = sample(servers)
            last += dead_cpu
            memory.append(rss)
            elapsed = time.monotonic() - start
            if elapsed >= (len(minute_samples) + 1) * 60:
                minute_samples.append(round(rss, 1))
                print(f'{len(minute_samples)}m, {rss:.1f} MiB RSS, {(last-first)/elapsed:.3f} mean cores',
                      file=sys.stderr, flush=True)
            if load.poll() is not None:
                break
        seconds = time.monotonic() - start
        status = load.wait(timeout=10)
        report = json.loads(load.stdout.read())
        report.update(streams_per_replica=counts, max_ride_streams=largest_ride,
                      overlap_percent=args.overlap_percent,
                      batch_requested=args.batch, authority_requested=args.authority)
        if overlap and report.get('streams') != len(streams):
            raise RuntimeError('rebuild the load driver for overlapping streams')
        if args.authority and report.get('sharing_sessions') != len(riders):
            raise RuntimeError('rebuild the load driver for sharing sessions')
        if args.batch and 'tuple_frames' not in report:
            raise RuntimeError('rebuild the load driver to negotiate batches')
        report['redis_command_counts'] = redis_activity(container)
        # Aggregate only. Never print a key or position from the fixture.
        info = subprocess.check_output(
            ['docker', 'exec', container, 'redis-cli', 'INFO', 'memory'], text=True)
        report['redis_bytes'] = {key: int(value) for line in info.splitlines()
                                 for key, _, value in [line.partition(':')]
                                 if key in {'used_memory', 'used_memory_peak', 'used_memory_dataset'}}
        if args.fail_after:
            report.update(fault)
            report.update(failed_replicas=args.fail_replicas, planned_streams_after_fault=final,
                          planned_max_ride_after_fault=final_ride,
                          within_80pct_budget=max(survivors) <= 204 and final_ride <= 102)
            if report['affected'] != sum(counts[:args.fail_replicas]):
                raise RuntimeError('driver and supervisor disagree on affected viewers')
            if fault.get('kill_ack_ms', 1000) >= 1000:
                print('failure exceeded injection window', file=sys.stderr)
                status = 1
        if args.rounds >= 120:
            time.sleep(10)
            report.update(rss_after_disconnect_mib=round(sample(servers)[1], 1),
                          rss_each_minute_mib=minute_samples)
        with binary.open('rb') as stream:
            sha = hashlib.file_digest(stream, 'sha256').hexdigest()
        report.update(binary_sha256=sha, procs=args.procs, go_gc=args.go_gc, capped=args.cap_replicas, window_ms=args.window_ms,
                      rides=args.rides, replicas=len(ports), rounds=args.rounds,
                      realtime_rss_first_mib=round(memory[0], 1),
                      realtime_rss_last_mib=round(memory[-1], 1),
                      realtime_cpu_cores=round((last-first)/seconds, 3),
                      realtime_rss_peak_mib=round(max(memory), 1),
                      realtime_rss_mean_mib=round(sum(memory)/len(memory), 1))
        print(json.dumps(report), flush=True)
        return status


if __name__ == '__main__':
    raise SystemExit(main())
