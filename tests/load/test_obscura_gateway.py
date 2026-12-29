"""Optional browser regression check. Set OBSCURA to the headless executable."""
import json
import os
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from obscura_gateway import ROUTES, check


@unittest.skipUnless(os.environ.get("OBSCURA"), "Set OBSCURA for the browser check")
class ObscuraTests(unittest.TestCase):
    def test_wait_for_all_responses_and_reject_unexpected_data(self):
        class Gateway(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                time.sleep(0.04)
                path = self.path.removeprefix("/api/v1/")
                if path == ROUTES["/rides"]:
                    data = {"total": 100, "data": [{"privacy": "PUBLIC"}] * 20}
                elif path == ROUTES["/bikes"]:
                    data = [{}]
                elif path == ROUTES["/me"]:
                    data = {}
                else:
                    self.send_error(404)
                    return
                body = json.dumps(data).encode()
                self.send_response(self.server.me_status if path == ROUTES["/me"] else 200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        with ThreadingHTTPServer(("127.0.0.1", 0), Gateway) as gateway:
            worker = Thread(target=gateway.serve_forever, args=(0.05,), daemon=True)
            worker.start()
            try:
                gateway.me_status = 401
                check(os.environ["OBSCURA"], gateway.server_port)
                gateway.me_status = 200
                with self.assertRaisesRegex(RuntimeError, "Obscura fixture failed"):
                    check(os.environ["OBSCURA"], gateway.server_port)
            finally:
                gateway.shutdown()
                worker.join()
