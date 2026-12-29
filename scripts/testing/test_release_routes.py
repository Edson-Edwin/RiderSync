"""Offline client/owner contracts and opt-in loopback tests of the actual Nginx routes."""
import http.client
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from contextlib import ExitStack
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
# Browser API path (except the root SSE subscription), local owner, hosted owner.
# Keep a query on each high-risk route to catch path rewrites or dropped arguments.
ROUTES = [
    ("POST", "/auth/login", "auth", "auth"),
    ("GET", "/users/me", "auth", "auth"),
    ("GET", "/users/me/tickets?page=0", "event", "event"),
    ("GET", "/events/categories", "event", "event"),
    ("GET", "/rides?mineOnly=true", "ride", "ride"),
    ("POST", "/rides/example/locations", "ride", "ride"),
    ("GET", "/rent/bikes/nearby?limit=1", "rental", "rental"),
    ("GET", "/chat/messages?ride_id=example", "chat", "chat"),
    ("GET", "/chat/events?ride_id=example", "chat", "chat"),
    ("POST", "/gps/nearby", "gps", "gps"),
    ("POST", "/tracking/check-off-route", "gps", "gps"),
    ("GET", "/ws/clock", "websocket", "websocket"),
    ("POST", "/ws/broadcast", "websocket", "websocket"),
    ("GET", "/ws/locations?ride_id=example&include_offline=true", "websocket", "websocket"),
    ("GET", "/ws/ingest", "websocket", "websocket"),
    ("GET", "/ws/tracking?ride_id=example&pulse=1&compact=1", "websocket", "websocket"),
    ("POST", "/routing/calculate-route", "routing", "ride"),
    ("GET", "/geocoding/search?q=fixture", "routing", "ride"),
    ("GET", "/geocoding/reverse", "routing", "ride"),
    ("POST", "/media/upload", "media", "media"),
    ("GET", "/media/files/example.png", "media", "media"),
    ("POST", "/ai/optimize-route", "ai", "ai"),
    ("POST", "/ai/safety-score", "ai", "ai"),
]
ORIGINS = {"auth": "AUTH", "ride": "RIDE", "rental": "RENTAL", "event": "EVENT",
           "websocket": "REALTIME", "chat": "CHAT", "gps": "GPS", "media": "MEDIA", "ai": "AI"}


def read(name):
    return (ROOT / name).read_text()


def uri(path):
    return path if path.startswith("/ws/tracking?") else "/api/v1" + path


class ReleaseRoutes(unittest.TestCase):
    def test_run_web_router_in_gateway_and_split_modes(self):
        paths = [(path, owner) for _, path, _, owner in ROUTES if uri(path) != path]
        overrides = {f"VITE_{name}_API_URL": f"https://{owner}.example/" for owner, name in ORIGINS.items()}
        script = """
            import {createApiRouter} from './frontend/src/apiRouting.js';
            const [paths, env] = JSON.parse(process.argv[1]);
            const resolve = createApiRouter(env);
            const fallback = createApiRouter();
            console.log(JSON.stringify(paths.map(([p]) => [fallback(p).url, resolve(p).url])));
        """
        output = subprocess.check_output(["node", "--input-type=module", "-e", script,
                                          json.dumps([paths, overrides])], cwd=ROOT)
        for (path, owner), urls in zip(paths, json.loads(output), strict=True):
            with self.subTest(path=path):
                self.assertEqual(urls, [uri(path), f"https://{owner}.example{uri(path)}"])
        self.assertIn("/ws/tracking?", read("frontend/src/api.js"))
        self.assertIn("ApiClient.realtimeOrigin}/ws/tracking", read("mobile/lib/services/live_location_feed.dart"))

    def test_local_and_hosted_service_inventory(self):
        services = yaml.safe_load(read("docker-compose.yml"))["services"]
        for _, path, owner, _ in ROUTES:
            with self.subTest(path=path):
                profiles = services[f"{owner}-service"].get("profiles", [])
                self.assertTrue(not profiles or "full" in profiles)
        self.assertIn("notification-service", services)
        self.assertIn("otp.requested", read("services/notification-service/main.go"))
        for manifest in ("render.hybrid.yaml", "render.hybrid.production.yaml"):
            entries = yaml.safe_load(read(manifest))["services"]
            by_path = {item["dockerfilePath"].removeprefix("./"): item for item in entries}
            for owner in ("auth", "ride", "rental", "event", "chat", "websocket"):
                self.assertIn(f"services/{owner}-service/Dockerfile", by_path)
            auth = by_path["services/auth-service/Dockerfile"]["envVars"]
            self.assertIn({"key": "EMAIL_DELIVERY_MODE", "value": "direct"}, auth)
        self.assertIn("services/gps-service/Dockerfile", read(".github/workflows/ci.yml"))

    def test_candidate_gateway_targets_and_external_gps(self):
        blueprint = subprocess.check_output([sys.executable, "scripts/india_candidate.py"], cwd=ROOT)
        services = {item["name"]: item for item in yaml.safe_load(blueprint)["services"]}
        gateway = next(item for item in services.values() if item["dockerfilePath"] == "./gateway/Dockerfile")
        origins = {var["key"]: var for var in gateway["envVars"]}
        for owner, name in ORIGINS.items():
            entry = origins[f"{name}_URL"]
            if owner == "gps":
                self.assertFalse(entry["sync"])
                continue
            target = services[entry["fromService"]["name"]]
            self.assertEqual(target["dockerfilePath"], f"./services/{owner}-service/Dockerfile")
            self.assertEqual(entry["fromService"]["envVarKey"], "RENDER_EXTERNAL_URL")

    def test_owner_registration(self):
        for _, path, local, hosted in ROUTES:
            route = uri(path).split("?")[0]
            for owner in {local, hosted}:
                directory = ROOT / "services" / f"{owner}-service"
                with self.subTest(route=route, owner=owner):
                    if owner in ("auth", "ride", "rental"):
                        # Combine controller and method mappings, including the ride ID template.
                        route_template = route.replace("/example/", "/{id}/")
                        for controller in (directory / "src/main/java").rglob("*Controller.java"):
                            source = controller.read_text()
                            prefix = re.search(r'@RequestMapping\("([^"]+)"\)', source)
                            if not prefix:
                                continue
                            base = prefix[1]
                            if route_template == base or any(base + suffix == route_template for suffix in
                                    re.findall(r'@(?:Get|Post)Mapping\("([^"]+)"\)', source)):
                                break
                        else:
                            self.fail(f"No Spring mapping for {route_template}")
                    elif owner == "event":
                        source = (directory / "cmd/server/main.go").read_text()
                        group, suffix = route.rsplit("/", 1)
                        self.assertIn(f'r.Group("{group}")', source)
                        self.assertIn(f'.GET("/{suffix}",', source)
                    elif owner == "ai":
                        self.assertIn(f'@app.post("{route}")', (directory / "main.py").read_text())
                    else:
                        prefix = route.removesuffix("example.png")
                        entry = "config.go" if owner == "media" else "main.go"
                        self.assertIn(f'HandleFunc("{prefix}",', (directory / entry).read_text())

    @unittest.skipUnless(os.environ.get("RUN_RELEASE_PROXY") == "1", "set RUN_RELEASE_PROXY=1 for local Nginx")
    def test_nginx_forwards_path_query_and_method(self):
        """Substitute only hostnames, ports and filesystem paths. No real upstream or token."""
        self.assertIsNotNone(shutil.which("nginx"))
        with tempfile.TemporaryDirectory() as tmp, ExitStack() as held:
            base = Path(tmp)
            addresses = {}
            for owner in {r[2] for r in ROUTES} | {"frontend", "gateway", "hybrid", "notification"}:
                sock = held.enter_context(socket.socket())
                sock.bind(("127.0.0.1", 0))
                addresses[owner] = "127.0.0.1:" + str(sock.getsockname()[1])
            config = proxy_config(base, addresses)
            (base / "nginx.conf").write_text(config)
            held.close()
            proc = subprocess.Popen(["nginx", "-p", tmp, "-c", "nginx.conf", "-e", "stderr"])
            try:
                for _ in range(100):
                    self.assertIsNone(proc.poll(), "Nginx exited during setup")
                    try:
                        with socket.create_connection(("127.0.0.1", int(addresses["frontend"].split(":")[1])), 0.1):
                            break
                    except OSError:
                        time.sleep(0.02)
                for method, path, local, hosted in ROUTES:
                    for target, expected in (("frontend", local), ("hybrid", hosted)):
                        with self.subTest(target=target, path=path):
                            conn = http.client.HTTPConnection(addresses[target], timeout=3)
                            try:
                                conn.request(method, uri(path))
                                response = conn.getresponse()
                                self.assertEqual(response.status, 200)
                                self.assertEqual(response.read().decode(), f"{expected} {method} {uri(path)}")
                            finally:
                                conn.close()
            finally:
                if proc.poll() is None:
                    proc.terminate()
                proc.wait(timeout=5)


def proxy_config(base, addresses):
    # Use the shipped routing blocks, including the optional origins generated by the entrypoint.
    env = {f"{name}_URL": f"https://{addresses[owner]}" for owner, name in ORIGINS.items()}
    env.update(PORT=addresses["hybrid"].split(":")[1], PROXY_READ_TIMEOUT="30s", CORS_ORIGINS="https://app.example")
    entry = read("gateway/docker-entrypoint.d/15-ridersync-config.sh").replace("/etc/nginx/conf.d/", f"{base}/")
    subprocess.run(["sh", "-c", entry], env=env, check=True)
    template = read("gateway/templates/default.conf.template")
    template = template.replace("include /etc/nginx/conf.d/optional-services.map;", (base / "optional-services.map").read_text())
    template = template.replace("include /etc/nginx/ridersync-proxy.inc;", read("gateway/ridersync-proxy.inc"))
    template = re.sub(r"\$\{([A-Z_]+)\}", lambda match: env[match[1]], template)
    template = template.replace("https://127.0.0.1:", "http://127.0.0.1:").replace("listen " + env["PORT"], "listen " + addresses["hybrid"])
    local = read("gateway/nginx.conf").rsplit("}", 1)[0]
    local = local.replace("listen 80;", "listen " + addresses["gateway"] + ";")
    local = re.sub(r"([a-z]+)-service:\d+", lambda match: addresses[match[1]], local)
    frontend = read("frontend/nginx.conf").replace("gateway:80", addresses["gateway"])
    frontend = frontend.replace("listen 80;", "listen " + addresses["frontend"] + ";")
    echoes = "".join(f'server {{ listen {address}; return 200 "{owner} $request_method $request_uri"; }}\n'
                     for owner, address in addresses.items() if owner not in ("hybrid", "gateway", "frontend"))
    cfg = ("daemon off; master_process off; pid nginx.pid;\n" + local + frontend
           + "limit_conn_zone $server_name zone=connections:1m;\n" + (base / "01-cors.conf").read_text()
           + template + echoes + "}\n")
    cfg = cfg.replace("/var/log/nginx/", f"{base}/").replace("/etc/nginx/ridersync-release/", f"{base}/")
    paths = " ".join(f"{kind}_temp_path {base}/{kind};" for kind in ("client_body", "proxy", "fastcgi", "uwsgi", "scgi"))
    return cfg.replace("http {", "http {\n    access_log off; " + paths, 1)


if __name__ == "__main__":
    unittest.main()
