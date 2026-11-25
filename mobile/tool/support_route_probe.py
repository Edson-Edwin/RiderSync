#!/usr/bin/env python3
"""Check gateway liveness and the authenticated support journey independently."""

import argparse
from http.client import HTTPException
import json
import math
import os
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


CASES = '/api/v1/users/me/support-cases'
MAX_PAYLOAD = 128 * 1024


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def check_support_route(origin, token, timeout=4):
    parsed = urlsplit(origin)
    if (not parsed.hostname or parsed.username is not None or parsed.password is not None
            or parsed.path not in ('', '/') or parsed.query or parsed.fragment
            or (parsed.scheme != 'https' and not (
                parsed.scheme == 'http' and parsed.hostname in ('127.0.0.1', '::1', 'localhost')))):
        raise ValueError('Use an HTTPS gateway origin or an HTTP loopback origin.')
    if not token or any(not 33 <= ord(char) <= 126 for char in token):
        raise ValueError('Supply a valid bearer token for a dedicated synthetic account.')
    if not math.isfinite(timeout) or not 0 < timeout <= 30:
        raise ValueError('The request timeout must be between zero and 30 seconds.')
    opener = build_opener(ProxyHandler({}), NoRedirect())

    def measure(path, headers, verify):
        started = time.monotonic()
        status = None
        try:
            with opener.open(Request(origin.rstrip('/') + path, headers=headers), timeout=timeout) as response:
                status = response.status
                outcome = 'ok' if status == 200 and verify(response) else 'unexpected_response'
        except HTTPError as error:
            status = error.code
            outcome = 'authentication_failed' if status in (401, 403) else 'http_error'
            error.close()
        except (URLError, OSError, HTTPException) as error:
            reason = error.reason if isinstance(error, URLError) else error
            outcome = 'timeout' if isinstance(reason, TimeoutError) else 'connection_error'
        return {'status': outcome, 'http_status': status,
                'seconds': round(time.monotonic() - started, 3)}

    def cases_response(response):
        if response.headers.get_content_type() != 'application/json':
            return False
        payload = response.read(MAX_PAYLOAD + 1)
        if len(payload) > MAX_PAYLOAD:
            return False
        try:
            cases = json.loads(payload)
        except (ValueError, UnicodeError):
            return False
        return isinstance(cases, list) and all(
            isinstance(case, dict) and 'id' in case and 'status' in case for case in cases)

    return {
        'gateway': measure('/health', {}, lambda response: True),
        'support': measure(CASES, {'Authorization': f'Bearer {token}', 'Accept': 'application/json'},
                           cases_response),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('origin', help='Gateway origin, with no path or query')
    parser.add_argument('--timeout', type=float, default=4, help='Seconds per request')
    args = parser.parse_args()
    try:
        report = check_support_route(args.origin, os.environ.get('RIDERSYNC_SUPPORT_PROBE_TOKEN'), args.timeout)
    except ValueError as error:
        parser.error(str(error))
    print(json.dumps(report))
    return 0 if all(probe['status'] == 'ok' for probe in report.values()) else 1


if __name__ == '__main__':
    raise SystemExit(main())
