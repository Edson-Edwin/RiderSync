#!/usr/bin/env python3
"""Wake RiderSync backends, then keep them warm for a bounded demo window.

Uses only Python's standard library and anonymous GET health requests.
Run from any directory: python3 /path/to/ridersync/scripts/warmup_services.py
"""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta
import json
import math
from pathlib import Path
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid


DEFAULT_CONFIG = Path(__file__).with_name('warmup_services.json')
HEALTH_PATHS = {'/health', '/health/ready', '/health/live'}
MAX_BODY = 65536


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def positive_number(raw):
    value = float(raw)
    if not math.isfinite(value) or value <= 0:
        raise argparse.ArgumentTypeError('must be a finite number greater than zero')
    return value


def load_services(path):
    services = json.loads(Path(path).read_text())
    if not isinstance(services, dict) or not services:
        raise ValueError('configuration must be a nonempty object of named services')
    for name, service in services.items():
        if not isinstance(service, dict) or not isinstance(service.get('url'), str):
            raise ValueError(f'{name}: provide a health endpoint URL')
        url = urllib.parse.urlsplit(service['url'])
        local = url.hostname in {'localhost', '127.0.0.1', '::1'}
        if (not url.hostname or (url.scheme != 'https' and not (url.scheme == 'http' and local))
                or url.username or url.password or url.query or url.fragment
                or url.path not in HEALTH_PATHS):
            raise ValueError(f'{name}: use an HTTPS /health, /health/ready or /health/live URL without credentials or query parameters')
        # Accessing port validates malformed port values before making any requests.
        _ = url.port
        statuses = service.get('statuses')
        if (not isinstance(statuses, list) or not statuses
                or any(not isinstance(s, str) or not s.strip() for s in statuses)):
            raise ValueError(f'{name}: provide a nonempty list of healthy status strings')
    return services


def probe(service, timeout):
    started = time.monotonic()
    # A unique query and no-cache headers prevent a cached health response from
    # pretending to wake the origin. No login credentials are sent or needed.
    url = service['url'] + '?' + urllib.parse.urlencode({'warmup': uuid.uuid4().hex})
    request = urllib.request.Request(url, headers={
        'User-Agent': 'Mozilla/5.0 RiderSync-Demo-Warmup/1.0',
        'Accept': 'application/json',
        'Cache-Control': 'no-cache, no-store',
        'Pragma': 'no-cache',
    }, method='GET')
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=timeout) as response:
            body = response.read(MAX_BODY + 1)
            if response.status != 200:
                return False, f'HTTP {response.status}'
            if len(body) > MAX_BODY:
                return False, 'health response too large'
            payload = json.loads(body)
            status = payload.get('status') if isinstance(payload, dict) else None
            if not isinstance(status, str) or status.casefold() not in {s.casefold() for s in service['statuses']}:
                return False, 'health status is not ready'
        return True, f'{time.monotonic() - started:.1f}s'
    except urllib.error.HTTPError as error:
        error.close()
        return False, f'HTTP {error.code}'
    except (OSError, ValueError, urllib.error.URLError):
        # Do not echo provider response bodies, redirects, query strings or secrets.
        return False, 'connection timeout/error or non-JSON health response'


def check_all(services, timeout):
    results = {}
    with ThreadPoolExecutor(max_workers=min(8, len(services))) as pool:
        futures = {pool.submit(probe, service, timeout): name for name, service in services.items()}
        for future in as_completed(futures):
            name = futures[future]
            results[name] = future.result()
    for name in services:
        healthy, detail = results[name]
        print(f'  {"OK" if healthy else "WAIT/FAIL":9} {name}: {detail}', flush=True)
    return all(result[0] for result in results.values())


def warm_up(services, startup_timeout, request_timeout):
    deadline = time.monotonic() + startup_timeout
    print('Waking services in parallel. Cold starts may take a few minutes.', flush=True)
    while time.monotonic() < deadline:
        if check_all(services, min(request_timeout, max(0.01, deadline - time.monotonic()))):
            return True
        remaining = deadline - time.monotonic()
        if remaining > 0:
            print('Not ready yet; retrying in up to 10 seconds...', flush=True)
            time.sleep(min(10, remaining))
    print('NOT READY: one or more services did not recover. Check their Render/provider logs; do not hand over yet.', flush=True)
    return False


def keep_warm(services, minutes, interval, request_timeout):
    deadline = time.monotonic() + minutes * 60
    end = datetime.now().astimezone() + timedelta(minutes=minutes)
    print(f'READY: all configured health checks passed. Testing window: {minutes:g} minutes, until {end:%H:%M:%S %Z}.', flush=True)
    print('Keep this terminal running and this computer awake. Ctrl+C stops the script, not the services.', flush=True)
    had_failure = False
    wait = interval
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        time.sleep(min(wait, remaining))
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        print(f'Keep-alive check ({remaining / 60:.1f} minutes left):', flush=True)
        healthy = check_all(services, min(request_timeout, remaining))
        had_failure |= not healthy
        if not healthy:
            print('WARNING: a service became unavailable; retrying in 10 seconds. This may affect the tester.', flush=True)
        wait = interval if healthy else min(interval, 10)
    print('Testing window complete; keep-alive requests stopped. Services may sleep again after inactivity.', flush=True)
    if had_failure:
        print('At least one check failed during this window; review the warnings above.', flush=True)
    return 1 if had_failure else 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', type=Path, default=DEFAULT_CONFIG, help='JSON service map (default: file beside this script)')
    parser.add_argument('--minutes', type=positive_number, default=15, help='testing window AFTER warm-up (default: 15)')
    parser.add_argument('--interval', type=positive_number, default=120, help='seconds between health requests (default: 120, maximum: 300)')
    parser.add_argument('--startup-timeout', type=positive_number, default=300, help='seconds allowed for all services to wake (default: 300)')
    parser.add_argument('--request-timeout', type=positive_number, default=20, help='per-request socket timeout in seconds (default: 20)')
    parser.add_argument('--check-only', action='store_true', help='wake and verify all services, then exit without the testing window')
    args = parser.parse_args(argv)
    if args.interval > 300:
        parser.error('--interval must be at most 300 seconds to leave room for retries before idle sleep')
    try:
        services = load_services(args.config)
    except (OSError, ValueError) as error:
        parser.error(f'invalid configuration: {error}')
    try:
        if not warm_up(services, args.startup_timeout, args.request_timeout):
            return 1
        if args.check_only:
            print('READY: all configured health checks passed. Check-only mode; no ongoing keep-alive.', flush=True)
            return 0
        return keep_warm(services, args.minutes, args.interval, args.request_timeout)
    except KeyboardInterrupt:
        print('\nStopped. No more health requests will be sent.', flush=True)
        return 130


if __name__ == '__main__':
    raise SystemExit(main())
