"""Full-stack local comparison. Never connects to an existing project or remote target."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from migration_contract import Contracts, schema_differences
from authority_stack import AuthorityStack, ROOT, bench, exercise

ORDER = ("rental", "ride", "auth")


def model(builds, selected):
    spec = bench.model("ridersync-", "ridersync-render-rides:test", None, "ridersync-render-auth:test",
                       ["gps-service=ridersync-render-gps:test", "websocket-service=ridersync-render-realtime:test",
                        "rental-service=ridersync-render-rentals:test", "event-service=ridersync-render-events:test"])
    services = spec["services"]
    services["ride-service"]["environment"]["RIDERSYNC_MAP_PILOT_ENABLED"] = "true"
    hashes = {}
    for short in (*ORDER, "gps", "websocket", "chat", "routing", "media"):
        name = short + "-service"
        item = services[name]
        java = short in ORDER and short not in selected
        if java:
            source = builds / "base/services" / name / "target" / (name + "-1.0.0.jar")
        else:
            source = builds / short
            item["entrypoint"] = ["/service"]
            if short in ORDER:
                item.update(image="alpine:3.23", user="65532:65532")
                item["environment"].update(PGUSER="roadsync", PGPASSWORD="${POSTGRES_PASSWORD}",
                    DATABASE_URL=f"postgresql://postgres:5432/{short}_db?sslmode=disable",
                    REDIS_URL="redis://redis:6379", KAFKA_BROKER="kafka:29092")
                if short == "ride":
                    item["environment"]["AUTH_DATABASE_URL"] = "postgresql://postgres:5432/auth_db?sslmode=disable"
        with source.open("rb") as stream:
            hashes[name] = hashlib.file_digest(stream, "sha256").hexdigest()
        item["volumes"] = item.get("volumes", []) + [{"type": "bind", "source": str(source), "read_only": True,
                            "target": "/app/app.jar" if java else "/service"}]
    return spec, hashes


class MigrationStack(AuthorityStack):
    def sql(self, db, stmt):
        return self.docker(*self.compose, "exec", "-T", "postgres", "psql", "-XAtq", "-v",
                           "ON_ERROR_STOP=1", "-U", "roadsync", "-d", db, stdin=stmt)

    def migrate(self):
        self.env.update(PGPASSWORD=self.env["POSTGRES_PASSWORD"])
        urls = [f"{s.upper()}_JDBC_URL=jdbc:postgresql://postgres:5432/{s}_db" for s in ORDER]
        self.docker("run", "--rm", "--network", self.project + "_private", "--pull", "never",
                    "--env", "PGUSER=roadsync", "--env", "PGPASSWORD",
                    *(arg for url in urls for arg in ("--env", url)),
                    "--volume", f"{self.builds}/migrate:/migrate:ro", "eclipse-temurin:21-jre-alpine",
                    "java", "-Xmx96m", "-XX:+UseSerialGC", "-cp", "/migrate:/migrate/BOOT-INF/lib/*",
                    "SchemaMigration", "split", timeout=120)

    def mixed(self, contracts, names):
        """One batch per second from five authenticated clients at the gateway."""
        groups, images = self.state(names)
        clients = [contracts.owner, contracts.rider, contracts.other, contracts.admin,
                   contracts.login(contracts.users[2])]
        def read(session):
            start = time.monotonic()
            user = contracts.api("users/me", session)
            assert user["id"] == session["user"]["id"]
            assert "total" in contracts.api("rides/stats/me", session)
            listings = contracts.api("rent/bikes/nearby?lat=9&lon=76&radius=10000", session)
            assert contracts.listing in {item["id"] for item in listings}
            return (time.monotonic()-start)*1000
        with ThreadPoolExecutor(max_workers=5) as pool:
            list(pool.map(read, clients))
            samples = [bench.sample(groups)]
            timings = []
            for tick in range(self.seconds):
                timings.extend(pool.map(read, clients))
                remaining = samples[0][0]+tick+1-time.monotonic()
                if remaining < 0:
                    raise RuntimeError("Missed mixed workload deadline")
                time.sleep(remaining)
                samples.append(bench.sample(groups))
        if self.state(names) != (groups, images):
            raise RuntimeError("Stack changed during mixed workload")
        report = bench.summarize(samples, [])
        ordered = sorted(timings)
        report.update(requests=len(timings)*3, journeys=len(timings),
                      journey_p95_ms=round(ordered[(95*len(timings)-1)//100], 3),
                      journey_p99_ms=round(ordered[(99*len(timings)-1)//100], 3))
        return report

    def settled_idle(self, names):
        # Let outstanding publications and cold connection setup finish.
        time.sleep(15)
        groups, images = self.state(names)
        result = bench.window(groups, 60)
        if self.state(names) != (groups, images):
            raise RuntimeError("Stack changed during settled idle window")
        return result

    def measure(self, last, trial):
        names = set(self.spec["services"])
        self.docker(*self.compose, "up", "-d", "--no-build", "--pull", "never", "--wait",
                    "postgres", "redis", "zookeeper", "kafka", timeout=120)
        # Let Java create the original histories in the upgrade rehearsal.
        if not self.rollback:
            print("migrating", file=sys.stderr, flush=True)
            self.migrate()
        print("starting services", file=sys.stderr, flush=True)
        start = time.monotonic()
        self.docker(*self.compose, "--profile", "full", "up", "-d", "--no-build", "--pull", "never",
                    "--no-recreate", timeout=180)
        port, routing = self.ready(names)
        report = dict(start_seconds=round(time.monotonic()-start, 3), routing_health=routing)
        self.sql("ride_db", bench.SEED)
        for i in range(10):
            bench.request(port, i % 5)
        time.sleep(3)
        groups, report["images"] = self.state(names)
        for label, target in (("idle", None), ("reads", port)):
            print(label, file=sys.stderr, flush=True)
            report[label] = bench.window(groups, self.seconds, target)
            if self.state(names) != (groups, report["images"]):
                raise RuntimeError("Stack changed during measurement")
        print("visibility and five riders", file=sys.stderr, flush=True)
        report["visibility"] = self.check_visibility(port)
        report["live"] = exercise(self, bench, port, self.rounds, True, True)
        print("business contracts", file=sys.stderr, flush=True)
        contracts = Contracts(self, port)
        contracts.write()
        contracts.verify()
        report["mixed"] = self.mixed(contracts, names)
        if self.sustain:
            print("extended live window", file=sys.stderr, flush=True)
            report["extended"] = exercise(self, bench, port, self.sustain, False, fixture=98)
            report["response_shapes"] = contracts.schemas()
        if self.browser:
            import obscura_gateway
            obscura_gateway.check(self.browser, port)
            report["obscura_gateway"] = True
        if self.rollback:
            original = contracts.schemas()
            report["schema_checks"] = len(original)
            report["candidate_hashes"] = model(self.builds, ORDER)[1]
            report["settled_idle_java"] = self.settled_idle(names)
            self.migrate()  # validate existing Flyway checksums on a populated database
            for order, arm in ((ORDER, ORDER), (reversed(ORDER), ())):
                for name in order:
                    print("switch", name, bool(arm), file=sys.stderr, flush=True)
                    key = name + "-service"
                    self.spec["services"][key] = model(self.builds, arm)[0]["services"][key]
                    self.file.write_text(json.dumps(self.spec))
                    self.recreate(key)
                    self.ready(names)
                    contracts.verify()
                    if name == "auth":
                        contracts.refresh()
                if arm:
                    differences = list(schema_differences(original, contracts.schemas()))
                    report["schema_differences"] = differences
                    for change in differences:
                        print(change, file=sys.stderr)
                    report["settled_idle_go"] = self.settled_idle(names)
                contracts.write()
                contracts.verify()
            report["round_trip"] = True
        else:
            contracts.refresh()
        report["contracts"] = dict(receipts=len(contracts.receipts), refresh=True, revoked_denied=True)
        self.state(names)
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("builds", type=Path)
    parser.add_argument("arm", choices=["java", "rentals", "rides", "go"])
    parser.add_argument("--seconds", type=int, default=10)
    parser.add_argument("--rounds", type=int, default=15)
    parser.add_argument("--sustain", type=int, default=60,
                        help="Additional live seconds after all services are warm, 0 to skip")
    parser.add_argument("--obscura", type=Path, help="Run a headless JS smoke after all timing windows")
    parser.add_argument("--rollback", action="store_true", help="After Java, switch each writer to Go and back")
    args = parser.parse_args()
    if args.rollback and args.arm != "java":
        parser.error("Start rollback on Java")
    if not (1 <= args.seconds <= 1800 and 1 <= args.rounds <= 1800 and 0 <= args.sustain <= 1800):
        parser.error("Invalid duration")
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    builds = args.builds.resolve(strict=True)
    selected = ORDER[:["java", "rentals", "rides", "go"].index(args.arm)]
    spec, hashes = model(builds, selected)
    with tempfile.TemporaryDirectory(prefix="rs-go-") as directory:
        stack = MigrationStack(Path(directory), spec)
        stack.builds, stack.seconds, stack.rounds = builds, args.seconds, args.rounds
        stack.rollback = args.rollback
        stack.sustain = args.sustain
        stack.browser = args.obscura
        report = stack.run("full", True)
        revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
        print(json.dumps(dict(report, arm=args.arm, revision=revision, mounted_sha256=hashes)))


if __name__ == "__main__":
    main()
