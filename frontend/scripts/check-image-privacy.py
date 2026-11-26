"""Check the production Nginx access and upstream error logs using a disposable image."""
import http.client
import re
import subprocess
import sys
import time
import uuid
from contextlib import ExitStack


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def verify(image):
    prefix = "rs-front-log-" + uuid.uuid4().hex[:12]
    marker = "private-fixture-" + uuid.uuid4().hex
    with ExitStack() as cleanup:
        docker("network", "create", prefix)
        cleanup.callback(docker, "network", "rm", prefix)
        # The upstream resolves but has no listener. This exercises Nginx's
        # upstream-error path as well as its successful static-file path.
        upstream = docker("run", "-d", "--network", prefix, "--network-alias", "gateway",
                          "--entrypoint", "sleep", image, "120")
        cleanup.callback(docker, "rm", "-f", upstream)
        server = docker("run", "-d", "--network", prefix, "-p", "127.0.0.1::80", image)
        cleanup.callback(docker, "rm", "-f", server)
        port = int(docker("port", server, "80/tcp").rsplit(":", 1)[1])
        for _ in range(50):
            try:
                connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
                connection.request("GET", "/?receipt=" + marker, headers={"Referer": marker, "User-Agent": marker})
                response = connection.getresponse()
                response.read()
                connection.close()
                if response.status == 200:
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise AssertionError("Frontend did not serve its index")

        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        connection.request("GET", "/api/private/" + marker, headers={"Authorization": "Bearer " + marker})
        response = connection.getresponse()
        response.read()
        connection.close()
        assert response.status == 502, "Expected a handled upstream failure"
        logs = subprocess.run(["docker", "logs", server], check=True, text=True, capture_output=True)
        output = logs.stdout + logs.stderr
        assert marker not in output, "Frontend logs included a private request value"
        for status in (200, 502):
            assert re.search(rf"(?m)^[0-9a-f]{{32}} GET {status} \d+ [\d.]+$", output), "Missing safe request record"


if __name__ == "__main__":
    verify(sys.argv[1])
    print("Frontend image served a static request and recorded a sanitized upstream failure.")
