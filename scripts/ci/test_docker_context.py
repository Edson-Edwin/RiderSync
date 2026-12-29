"""Check Docker's own ignore semantics without sending checkout contents to a builder."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
JAVA = {"pom.xml", "src/main/java/a/B.java", "src/main/resources/application.yml",
        "src/main/resources/db/migration/V1__init.sql"}
CONTEXTS = {
    ".": {"services/chat-service/migrations/schema.sql", "services/chat-service/summary/model.json",
          "services/chat-service/summary/engine.mjs", "services/platform/identity/verify.go",
          "services/gps-service/go.sum", "services/websocket-service/proto/ws.pb.go",
          "services/notification-service/main.go", "services/event-service/migrations/001_events.up.sql",
          "services/event-service/cmd/server/main.go", "services/routing-service/go.mod",
          "services/media-service/main.go"},
    "frontend": {"package.json", "package-lock.json", "vite.config.js", "index.html", "src/App.jsx",
                 "src/components/Map.tsx", "public/Logo.png", "nginx.conf"},
    "gateway": {"nginx.render.conf", "templates/default.conf.template",
                "docker-entrypoint.d/15-ridersync-config.sh"},
    "services/auth-service": JAVA,
    "services/ride-service": JAVA,
    "services/rental-service": JAVA,
    "services/ai-service": {"main.py", "requirements.txt"},
}


class DockerContextTests(unittest.TestCase):
    @unittest.skipUnless(os.environ.get("GITHUB_ACTIONS") == "true" or os.environ.get("CHECK_DOCKER_CONTEXT") == "1",
                         "Set CHECK_DOCKER_CONTEXT=1 with Docker running")
    def test_only_build_inputs_are_sent(self):
        cache = ROOT / "build/local-cache/tmp"
        cache.mkdir(parents=True, exist_ok=True)
        excluded = {".env", ".env.production", ".aws/config", "cookies.txt", ".git/config",
                    "secrets/key.pem", "node_modules/x.js", "coverage/index.html", "build/cache.go",
                    "target/app.jar", "test-results/trace.zip", "screenshots/image.png", "app.log",
                    "src/.env.local", "services/gps-service/.env", "services/chat-service/server_test.go"}
        for name, inputs in CONTEXTS.items():
            with self.subTest(context=name), tempfile.TemporaryDirectory(dir=cache) as temp:
                source, output = Path(temp, "context"), Path(temp, "output")
                for path in inputs | excluded:
                    marker = source / path
                    marker.parent.mkdir(parents=True, exist_ok=True)
                    marker.touch()
                (source / ".dockerignore").write_bytes((ROOT / name / ".dockerignore").read_bytes())
                result = subprocess.run(
                    ["docker", "buildx", "build", "--network=none", "--output", f"type=local,dest={output}",
                     "-f", "-", str(source)],
                    input="FROM scratch\nCOPY . /\n", text=True, timeout=30, capture_output=True,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                delivered = {str(p.relative_to(output)) for p in output.rglob("*") if p.is_file()}
                self.assertEqual(delivered, inputs)
