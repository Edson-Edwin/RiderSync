"""Use Obscura's DOM and JavaScript engine on a disposable, loopback-only fixture."""
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import tempfile
from threading import Thread

# The fixed routes cannot be supplied by a browser or redirected to another host.
ROUTES = {"/rides": "rides?paginate=true&limit=20&page=0",
          "/bikes": "rent/bikes/nearby?lat=9&lon=76&radius=10000",
          "/me": "users/me"}
PAGE = b"""<!doctype html><title>RiderSync contract check</title>
<body><main id="result">waiting</main>
<script>
(async function check() {
  const [rides, bikes, me] = await Promise.all(
    ['/rides','/bikes','/me'].map(path => fetch(path)));
  const page = await rides.json(), listings = await bikes.json();
  const passed = rides.ok && page.total === 100 && page.data.length === 20 &&
    page.data.every(r => r.privacy === 'PUBLIC' && !r.join_code) &&
    bikes.ok && listings.length === 1 && [401,403].includes(me.status);
  document.querySelector('#result').textContent = passed ? 'contracts-passed' : 'unexpected-data';
})();
</script></body>"""


def check(browser, gateway):
    class Fixture(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            path = ROUTES.get(self.path)
            if self.path == "/":
                status, payload, mime = 200, PAGE, "text/html"
            elif path:
                client = HTTPConnection("127.0.0.1", gateway, timeout=5)
                try:
                    client.request("GET", "/api/v1/"+path)
                    response = client.getresponse()
                    status, payload, mime = response.status, response.read(1 << 20), "application/json"
                finally:
                    client.close()
            else:
                self.send_error(404)
                return
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server, tempfile.TemporaryDirectory() as home:
        worker = Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        worker.start()
        try:
            # Leave settling adaptive. An explicit --wait always sleeps for its full duration.
            command = [str(Path(browser).resolve(strict=True)), "fetch",
                       f"http://127.0.0.1:{server.server_port}/", "--allow-private-network",
                       "--timeout", "8", "--quiet", "--eval",
                       "document.querySelector('#result').textContent"]
            result = subprocess.run(command, capture_output=True, text=True, timeout=15,
                                    cwd=home, env={"HOME": home, "PATH": "/usr/bin:/bin"})
            if result.returncode or result.stdout.strip().strip('"') != "contracts-passed":
                raise RuntimeError(f"Obscura fixture failed (exit {result.returncode})")
        finally:
            server.shutdown()
            worker.join()
