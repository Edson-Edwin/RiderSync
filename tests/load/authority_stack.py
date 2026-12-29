"""Run actual Auth, Rides, GPS and realtime builds on the disposable local stack.

Receives only paths to local test builds. No external target or credentials.
See docs/authority-qualification.adoc for the expected local runtime images.
"""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import uuid
from datetime import datetime, timezone

from realtime_failover import test_token
from five_riders import exercise

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.testing import benchmark_stack as bench


class AuthorityStack(bench.Stack):
    rider_rounds = 0
    verify_chat = False
    verify_map = False
    verify_isolation = False
    verify_telemetry = False
    compare_listener = False

    def measure(self, last, trial):
        report = super().measure(last, trial)
        port, _ = self.ready({n for n, item in self.spec["services"].items()
                              if not item.get("profiles") or "live" in item["profiles"] or last == "full"})
        if self.compare_listener:
            report["listener_windows"] = self.listener_screen(report["images"], port)
        report["checks"] = self.check_visibility(port)
        if self.verify_isolation:
            port, _ = self.ready(report["images"])
        if self.rider_rounds:
            report["five_riders"] = exercise(self, bench, port, self.rider_rounds, self.verify_chat, self.verify_map)
        if self.verify_telemetry:
            # Exercise the legacy producer on the same disposable broker, without
            # exposing any broker listener on the host or changing live mode.
            executable = self.directory / "telemetry.test"
            subprocess.run(["go", "test", "-c", "-tags=nomsgpack", "-o", executable, "."],
                           cwd=ROOT / "services/websocket-service", check=True,
                           env={**os.environ, "GOWORK": "off", "CGO_ENABLED": "0"})
            result = self.docker("run", "--rm", "--pull", "never", "--network", self.project + "_private",
                                 "--memory", "256m", "--cpus", "1", "--env", "WS_KAFKA_TEST_BROKER=kafka:29092",
                                 "--volume", f"{executable}:/probe:ro", "--entrypoint", "/probe",
                                 self.spec["services"]["redis"]["image"], "-test.v",
                                 "-test.run=^TestKafkaAcknowledgedTelemetryDelivery$", "-test.timeout=60s", timeout=75)
            if "--- PASS: TestKafkaAcknowledgedTelemetryDelivery" not in result:
                raise RuntimeError("Legacy telemetry acknowledgment check did not run")
            report["legacy_telemetry_ack"] = True
        return report

    def listener_screen(self, names, port):
        """Vary only the Rides diagnostic listener on the same persisted stack."""
        rows = []
        for enabled in ("true", "false"):
            self.spec["services"]["ride-service"]["environment"][
                "RIDERSYNC_USER_CREATED_LISTENER_ENABLED"] = enabled
            self.file.write_text(json.dumps(self.spec))
            self.recreate("ride-service")
            if self.ready(names)[0] != port:
                raise RuntimeError("Gateway replaced during listener comparison")
            groups, images = self.state(names)
            bench.window(groups, 10, port)
            for _ in range(2):
                row = bench.window(groups, 10, port)
                if self.state(names) != (groups, images):
                    raise RuntimeError("Stack changed during listener comparison")
                rows.append(dict(enabled=enabled == "true", **row))
        return rows

    def isolate_store(self):
        """Rehearse the existing operator procedure only in this fresh test project."""
        args = [*self.compose, "--profile", "full"]
        clients = ["auth-service", "ride-service", "gps-service", "websocket-service"]
        self.docker(*args, "stop", "-t", "5", "gateway")
        self.docker(*args, "stop", "-t", "5", *clients, "redis")
        # Leave the pre-stop RDB on the quarantined volume. Never boot from it.
        self.spec["volumes"]["clean_redis"] = {}
        self.spec["services"]["redis"]["volumes"] = ["clean_redis:/data"]
        # Keep the old volume owned by the fixture through Compose teardown.
        # Only an offline checker can mount it. The replacement has no such mount.
        self.spec["services"]["quarantine"] = {
            "image": self.spec["services"]["redis"]["image"], "network_mode": "none",
            "volumes": ["redis_data:/quarantine:ro"], "profiles": ["full"],
            "entrypoint": ["redis-check-rdb", "/quarantine/pre-stop.rdb"],
        }
        self.file.write_text(json.dumps(self.spec))
        self.docker(*args, "run", "--no-deps", "--rm", "--pull", "never", "-T", "quarantine")
        def replace(*services):
            self.docker(*args, "up", "--no-deps", "--force-recreate", "--no-build", "--pull",
                        "never", "--wait", "--wait-timeout", "90", "-d", *services, timeout=120)
        replace("redis")
        if self.docker(*args, "exec", "-T", "redis", "redis-cli", "DBSIZE") != "0":
            raise RuntimeError("Replacement store was not empty")
        replace(*clients)
        replace("gateway")
        return self.ready([*clients, "routing-service"])[0]

    def check_visibility(self, port):
        def sql(db, statement):
            return self.docker(*self.compose, "exec", "-T", "postgres", "psql", "-XAtq",
                               "-v", "ON_ERROR_STOP=1", "-U", "roadsync", "-d", db, stdin=statement)

        ride, owner = map(uuid.UUID, sql("ride_db", "SELECT id,creator_id FROM rides_schema.rides WHERE title='Fixture 100'").split("|"))
        rider = uuid.uuid4()
        for user in (owner, rider):
            sql("auth_db", f"""INSERT INTO auth_schema.users(id,email,hashed_password,full_name,is_verified)
                VALUES ('{user}','{user}@example.invalid','fixture','Test rider',true)""")
        sql("ride_db", f"""UPDATE rides_schema.rides SET status='ACTIVE' WHERE id='{ride}';
                            INSERT INTO rides_schema.ride_participants(ride_id,user_id,role,status)
                             VALUES ('{ride}','{rider}','RIDER','ACCEPTED')""")

        def call(user, route, payload=None, expected=200, method=None):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=7)
            try:
                headers = {"Authorization": "Bearer " + test_token(self.env["JWT_SECRET"], str(user)),
                           "Content-Type": "application/json"}
                conn.request(method or ("POST" if payload else "GET"), "/api/v1/" + route,
                             json.dumps(payload) if payload else None, headers)
                response = conn.getresponse()
                if response.status != expected:
                    raise RuntimeError(f'{route.split("/")[0]} got HTTP {response.status}, wanted {expected}')
                body = response.read()
                return json.loads(body) if body and expected < 400 else None
            finally:
                conn.close()

        area = dict(ride_id=str(ride), latitude=0.0, longitude=0.0)
        def visible(count):
            answers = {
                "realtime": len(call(owner, f"ws/locations?ride_id={ride}&include_offline=false")),
                "rides": len(call(owner, f"rides/{ride}/locations")),
                "gps": call(owner, f"gps/ride/{ride}")["count"],
                "nearby": call(owner, "gps/nearby", dict(area, radius_km=5))["count"],
            }
            if set(answers.values()) != {count}:
                raise RuntimeError(f"expected {count} visible riders, got {answers}")

        def timestamp():
            return datetime.now(timezone.utc).isoformat()
        fix = dict(area, speed_kmh=10, timestamp=timestamp(), sharing_session=uuid.uuid4().hex, start_sharing=True)
        ack = call(rider, "ws/broadcast", fix)
        if not ack["distributed"] or not ack["gps_persisted"] or ack["telemetry_queued"]:
            raise RuntimeError("expected one shared commit")
        visible(1)
        if self.verify_isolation:
            self.docker(*self.compose, "exec", "-T", "redis", "sh", "-ec",
                        "redis-cli SAVE | grep -qx OK && cp /data/dump.rdb /data/pre-stop.rdb "
                        "&& redis-check-rdb /data/pre-stop.rdb >/dev/null")
        call(rider, "gps/location", dict(fix, timestamp=timestamp(), start_sharing=False), expected=202)
        call(rider, "ws/broadcast", dict(fix, timestamp=timestamp(), start_sharing=False, speed_kmh=-1))
        call(rider, f"rides/{ride}/locations", dict(fix, speedKmh=10))
        call(rider, "gps/location", fix, expected=403)
        visible(0)
        call(rider, "ws/broadcast", dict(fix, timestamp=timestamp(), sharing_session=uuid.uuid4().hex))
        visible(1)
        call(owner, f"rides/{ride}/participants/{rider}", expected=204, method="DELETE")
        visible(0)
        call(rider, "ws/broadcast", dict(fix, timestamp=timestamp()), expected=403)
        call(rider, f"ws/locations?ride_id={ride}", expected=403)
        result = dict(two_members=True, readers=4, late_writes_hidden=True, explicit_restart=True,
                      removed_member_denied=True)
        if self.verify_isolation:
            start = time.monotonic()
            port = self.isolate_store()
            visible(0)
            call(rider, f"ws/locations?ride_id={ride}", expected=403)
            call(rider, "ws/broadcast", dict(fix, timestamp=timestamp()), expected=403)
            fresh = dict(fix, timestamp=timestamp(), sharing_session=uuid.uuid4().hex)
            call(owner, "ws/broadcast", fresh)
            visible(1)
            call(owner, "ws/broadcast", dict(fresh, timestamp=timestamp(), start_sharing=False, speed_kmh=-1))
            visible(0)
            result.update(stale_copy_isolated=True, manual_drill_seconds=round(time.monotonic() - start, 3))
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gps", type=Path, required=True)
    parser.add_argument("--realtime", type=Path, required=True)
    parser.add_argument("--control-java", type=Path,
                        help="Control arm only. Path to baseline services/ containing packaged Auth and Rides")
    parser.add_argument("--full", action="store_true")
    parser.add_argument("--broker-replay", action="store_true")
    parser.add_argument("--chat", type=Path, help="Mount a fresh chat executable")
    parser.add_argument("--rides-jar", type=Path, help="Isolated build of the current ride service")
    parser.add_argument("--routing", type=Path, help="Mount a fresh routing executable")
    parser.add_argument("--five-riders", type=int, default=0, metavar="SECONDS")
    parser.add_argument("--verify-chat", action="store_true", help="Recreate chat after the five-rider test")
    parser.add_argument("--verify-map", action="store_true", help="Exercise authorized GraphQL revisions and removal")
    parser.add_argument("--verify-isolation", action="store_true", help="Rehearse a clean start with a quarantined RDB")
    parser.add_argument("--verify-telemetry", action="store_true", help="Run the Go Kafka delivery test in the fixture")
    parser.add_argument("--compare-listener", action="store_true", help="Screen warmed reads with the Rides listener on/off")
    parser.add_argument("--min-spare", type=int, choices=(1, 2, 3, 4))
    parser.add_argument("--rental-idle", type=int, choices=(1, 2))
    args = parser.parse_args()
    if (args.verify_isolation or args.verify_telemetry or args.compare_listener) and args.control_java:
        parser.error("extra recovery checks require authority mode")
    if not 0 <= args.five_riders <= 1800 or (args.five_riders and args.control_java):
        parser.error("five-rider fixtures require authority mode and at most 1800 rounds")
    if (args.verify_chat or args.verify_map) and not args.five_riders:
        parser.error("--verify-chat and --verify-map require --five-riders")
    if args.rental_idle and not args.full:
        parser.error("--rental-idle requires --full")
    spec = bench.model("ridersync-", "ridersync-render-rides:test", args.min_spare, "ridersync-render-auth:test",
                       ["gps-service=ridersync-render-gps:test", "websocket-service=ridersync-render-realtime:test",
                        "rental-service=ridersync-render-rentals:test", "event-service=ridersync-render-events:test"])
    hashes = {}
    builds = {"gps-service": args.gps, "websocket-service": args.realtime}
    if args.verify_map:
        spec["services"]["ride-service"]["environment"]["RIDERSYNC_MAP_PILOT_ENABLED"] = "true"
    if args.rental_idle:
        spec["services"]["rental-service"]["environment"]["SPRING_DATASOURCE_HIKARI_MINIMUMIDLE"] = str(args.rental_idle)
    for name, path in (("chat-service", args.chat), ("routing-service", args.routing)):
        if path:
            builds[name] = path
            spec["services"][name]["entrypoint"] = ["/service"]
    for name in ("auth-service", "ride-service"):
        builds[name] = (args.control_java or ROOT / "services") / name / "target" / (name + "-1.0.0.jar")
    if args.rides_jar:
        builds["ride-service"] = args.rides_jar
    for name, build in builds.items():
        source = build.resolve(strict=True)
        if not source.is_file():
            parser.error("expected regular files")
        with source.open("rb") as stream:
            hashes[name] = hashlib.file_digest(stream, "sha256").hexdigest()
        target = "/app/app.jar" if name in bench.JAVA else "/service"
        service = spec["services"][name]
        service["volumes"] = [{"type": "bind", "source": str(source), "target": target, "read_only": True}]
        if "REALTIME_AUTHORITY_ENABLED" in service["environment"]:
            service["environment"]["REALTIME_AUTHORITY_ENABLED"] = "false" if args.control_java else "true"
    with tempfile.TemporaryDirectory(prefix="rs-authority-") as directory:
        stack = (bench.Stack if args.control_java else AuthorityStack)(Path(directory), spec)
        stack.rider_rounds = args.five_riders
        stack.verify_chat = args.verify_chat
        stack.verify_map = args.verify_map
        stack.verify_isolation = args.verify_isolation
        stack.verify_telemetry = args.verify_telemetry
        stack.compare_listener = args.compare_listener
        report = stack.run("full" if args.full else "live", True, verify_broker=args.broker_replay)
        report.update(trial=True, mounted_sha256=hashes, authority=not args.control_java)
        report.update(min_spare=args.min_spare, rental_idle=args.rental_idle, map_pilot=args.verify_map)
        print(json.dumps(report))


if __name__ == "__main__":
    main()
