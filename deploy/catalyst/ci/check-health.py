"""Require JSON liveness and Redis readiness, rejecting Catalyst login redirects."""
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def healthy(opener, origin):
    for path in ('/health', '/health/ready'):
        with opener.open(origin + path, timeout=20) as response:
            body = json.load(response)
            if response.status != 200 or body.get('status') != 'UP':
                return False
            if path == '/health' and body.get('service') != 'gps-service':
                return False
    return True


def main():
    origin = os.environ.get('CATALYST_GPS_URL', '').rstrip('/')
    url = urllib.parse.urlsplit(origin)
    if (url.scheme != 'https' or not url.hostname or url.username or url.password
            or url.query or url.fragment or url.path):
        raise SystemExit('Set CATALYST_GPS_URL to the generated HTTPS origin, then rerun after configuring AppSail (hosting guide step 9).')
    opener = urllib.request.build_opener(NoRedirect())
    for attempt in range(12):
        try:
            if healthy(opener, origin):
                print('GPS liveness and Redis readiness passed.')
                return
        except (OSError, ValueError, AttributeError):
            pass
        print(f'Waiting for GPS readiness ({attempt + 1}/12)')
        time.sleep(10)
    raise SystemExit('GPS verification failed. Check AppSail logs, JWT/Redis/ride settings and Catalyst Authentication. Upload alone is not a successful deployment.')


if __name__ == '__main__':
    main()
