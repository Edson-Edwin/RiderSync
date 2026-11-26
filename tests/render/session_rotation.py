"""Rehearse a signer rollover against a running, disposable e2e-api Compose fixture.

Pass the path to a wrapper that invokes docker compose with the fixture's
project name, compose files and env file. Only loopback gateway and mailbox
ports are accepted. Additional Auth and Events containers are removed on exit.
"""
import argparse
from contextlib import ExitStack
from pathlib import Path
import re
import subprocess
import tempfile
import time
import uuid

import requests

ROOT = Path(__file__).resolve().parents[2]


def command(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.PIPE).strip()


def origin(address):
    if not re.fullmatch(r"127\.0\.0\.1:[0-9]+", address):
        raise ValueError("Publish the fixture port only on 127.0.0.1")
    return "http://" + address


def ready(url, path):
    for _ in range(90):
        try:
            if requests.get(url + path, timeout=2).ok:
                return
        except requests.ConnectionError:
            pass
        time.sleep(1)
    raise RuntimeError("Rotation fixture did not become ready")


def register(gateway, mailbox):
    email = f"rotation-{uuid.uuid4().hex}@example.invalid"
    credentials = {"email": email, "password": "RotationOnly-" + uuid.uuid4().hex}
    response = requests.post(gateway + "/api/v1/auth/register",
                             json={**credentials, "full_name": "Rotation Fixture"}, timeout=10)
    response.raise_for_status()
    for _ in range(60):
        for mail in requests.get(mailbox, timeout=5).json():
            if mail["to"][0]["email"] == email and "verification" in mail["subject"].lower():
                otp = re.search(r"\b\d{6}\b", mail["textContent"]).group()
                verified = requests.post(gateway + "/api/v1/auth/verify-otp",
                                         json={"email": email, "otp": otp}, timeout=10)
                verified.raise_for_status()
                return credentials, verified.json()["access_token"]
        time.sleep(.5)
    raise RuntimeError("Fixture did not receive verification mail")


def check(url, path, bearer, expected):
    response = requests.get(url + path, headers={"Authorization": "Bearer " + bearer}, timeout=10)
    if response.status_code != expected:
        raise AssertionError(f"{path} expected HTTP {expected}, got {response.status_code}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("compose_wrapper")
    args = parser.parse_args()
    compose = str(Path(args.compose_wrapper).resolve())
    gateway = origin(command(compose, "port", "gateway", "80"))
    mailbox = origin(command(compose, "port", "test-provider", "8080"))
    credentials, old = register(gateway, mailbox)
    first_key = command(compose, "exec", "-T", "event-service", "cat",
                        "/run/ridersync/public/JWT_VERIFICATION_KEYS")
    tag = "rs-rotate-" + uuid.uuid4().hex[:12]
    with tempfile.TemporaryDirectory() as stage, ExitStack() as cleanup:
        work = Path(stage)
        subprocess.run(["sh", ROOT / "deploy/identity/init-keys.sh", work / "private", work / "public"], check=True)
        signer = work / "private/signer.pk8"
        new_key = work / "public/JWT_VERIFICATION_KEYS"
        overlap = work / "overlap"
        overlap.write_text(first_key + "," + new_key.read_text().strip())
        overlap.chmod(0o644)

        def instance(service, suffix, port, ring, extra):
            name = tag + "-" + suffix
            subprocess.run([compose, "run", "--no-deps", "-d", "--name", name,
                            "-p", f"127.0.0.1::{port}",
                            "-v", f"{ring}:/rotation/keys:ro", "-e", "JWT_VERIFICATION_KEYS_FILE=/rotation/keys",
                            *extra, service], check=True, capture_output=True)
            cleanup.callback(subprocess.run, ["docker", "rm", "-f", name], capture_output=True)
            url = origin(command("docker", "port", name, f"{port}/tcp"))
            ready(url, "/health" if service == "auth-service" else "/health/ready")
            return name, url

        def pair(stage_name, ring):
            auth_name, auth = instance("auth-service", stage_name + "-auth", 8081, ring, [
                "-v", f"{signer}:/rotation/signer:ro", "-e", "JWT_SIGNING_PRIVATE_KEY_FILE=/rotation/signer"])
            _, events = instance("event-service", stage_name + "-event", 8090, ring, [
                "-e", f"AUTH_SERVICE_URL=http://{auth_name}:8081"])
            return auth, events

        auth, events = pair("overlap", overlap)
        login = requests.post(auth + "/api/v1/auth/login", json=credentials, timeout=15)
        login.raise_for_status()
        new = login.json()["access_token"]
        for token in (old, new):
            check(auth, "/api/v1/auth/session-identity", token, 200)
            check(events, "/api/v1/users/me/tickets", token, 200)
        print("PASS: existing and newly issued tokens accepted by Auth and public-key Events")
        auth, events = pair("retired", new_key)
        for target, path in [(auth, "/api/v1/auth/session-identity"), (events, "/api/v1/users/me/tickets")]:
            check(target, path, old, 401)
            check(target, path, new, 200)
        print("PASS: retired token denied and current token accepted at both HTTP boundaries")


if __name__ == "__main__":
    main()
