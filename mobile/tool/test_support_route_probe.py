from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
import time
import unittest

from support_route_probe import CASES, check_support_route


class SupportProbeTests(unittest.TestCase):
    def setUp(self):
        self.requests = []
        self.support_response = (200, 'application/json', b'[{"id":"fixture","status":"OPEN"}]')
        self.delay = 0
        scenario = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                scenario.requests.append((self.path, self.headers.get('Authorization')))
                if self.path == '/health':
                    status, mime, payload = 200, 'text/plain', b'alive'
                else:
                    time.sleep(scenario.delay)
                    status, mime, payload = scenario.support_response
                self.send_response(status)
                self.send_header('Content-Type', mime)
                if status == 302:
                    self.send_header('Location', '/other')
                self.end_headers()
                try:
                    self.wfile.write(payload)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.01})
        self.thread.start()
        self.addCleanup(self.close_server)
        self.origin = f'http://127.0.0.1:{self.server.server_port}'

    def close_server(self):
        self.server.shutdown()
        self.thread.join()
        self.server.server_close()

    def test_checks_both_routes_without_returning_support_records(self):
        report = check_support_route(self.origin, 'synthetic-token')
        self.assertEqual(self.requests, [('/health', None), (CASES, 'Bearer synthetic-token')])
        for result in report.values():
            self.assertEqual(result['status'], 'ok')
            self.assertEqual(set(result), {'status', 'http_status', 'seconds'})

    def test_detects_slow_support_despite_healthy_gateway(self):
        self.delay = 0.25
        report = check_support_route(self.origin, 'synthetic-token', timeout=0.05)
        self.assertEqual(report['gateway']['status'], 'ok')
        self.assertEqual(report['support']['status'], 'timeout')

    def test_reports_rejected_token_separately_and_never_follows_redirect(self):
        self.support_response = (401, 'application/json', b'{}')
        self.assertEqual(check_support_route(self.origin, 'expired-token')['support']['status'],
                         'authentication_failed')
        self.requests.clear()
        self.support_response = (302, 'text/plain', b'')
        self.assertEqual(check_support_route(self.origin, 'synthetic-token')['support']['http_status'], 302)
        self.assertEqual([path for path, _ in self.requests], ['/health', CASES])

    def test_rejects_a_successful_spa_fallback_or_unexpected_json(self):
        for mime, payload in [('text/html', b'<html>App</html>'), ('application/json', b'{"ok":true}')]:
            with self.subTest(mime=mime, payload=payload):
                self.support_response = (200, mime, payload)
                self.assertEqual(check_support_route(self.origin, 'synthetic-token')['support']['status'],
                                 'unexpected_response')

    def test_rejects_unencrypted_remote_origin_and_unsafe_header(self):
        with self.assertRaises(ValueError):
            check_support_route('http://example.test', 'synthetic-token')
        with self.assertRaises(ValueError):
            check_support_route(self.origin, 'bad\r\nheader')
        self.assertEqual(self.requests, [])
