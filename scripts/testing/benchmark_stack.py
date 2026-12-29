#!/usr/bin/env python3
r"""Disposable Linux Compose benchmark from docs/resource-budget.adoc.

Uses only prebuilt local images and the local Docker socket. No builds, pulls,
.env, host credentials, persistent volumes or existing Compose projects.
Run from the repository root with Python 3.11+, PyYAML and Compose v2.

    python3 scripts/testing/benchmark_stack.py --trial
    python3 scripts/testing/benchmark_stack.py --profile default --pairs 3 \
        --candidate-ride-image ridersync-render-rides:test > results.jsonl
    python3 scripts/testing/benchmark_stack.py --candidate-min-spare 1 --pairs 3

Each line of stdout records one complete new stack; errors go to stderr.
Use separate runs to evaluate code and idle worker changes independently.
"""
import argparse
import http.client
import json
import math
import os
import platform
import re
import secrets
import signal
import statistics
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
PROFILES = ("default", "live", "full")
JAVA = {"auth-service", "ride-service", "rental-service"}
INFRA = {"postgres", "redis", "kafka", "zookeeper", "gateway"}
VOLUMES = {"postgres_data", "media_data", "redis_data", "kafka_data", "zookeeper_data", "zookeeper_log"}
PROBES = {
    "auth-service": "8081/health", "ride-service": "8082/health",
    "routing-service": "8087/health", "notification-service": "8089/health",
    "frontend": "80/", "gps-service": "8083/health/ready",
    "websocket-service": "8084/health/ready",
    "chat-service": "8085/health/ready", "rental-service": "8080/health",
    "media-service": "8088/health", "ai-service": "8086/health",
    "event-service": "8090/health/ready",
}
SEED = """
BEGIN;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM rides_schema.rides) THEN
    RAISE EXCEPTION 'Expected an empty fixture database';
 END IF;
END $$;
INSERT INTO rides_schema.rides(creator_id,title,status,privacy,scheduled_at,created_at)
 SELECT gen_random_uuid(), 'Fixture ' || n, 'PUBLISHED', 'PUBLIC',
        now() + interval '1 day', now() - n * interval '1 second'
 FROM generate_series(1,100) n;
INSERT INTO rides_schema.ride_participants(ride_id,user_id,role,status)
 SELECT id,creator_id,'LEADER','ACCEPTED' FROM rides_schema.rides;
INSERT INTO rides_schema.waypoints(ride_id,sequence_order,location_name,latitude,longitude)
 SELECT id,n,'Stop ' || n,0.0,0.0 FROM rides_schema.rides CROSS JOIN generate_series(0,2) n;
COMMIT;
"""


def model(prefix, ride_image, min_spare, auth_image=None, service_images=()):
    """Copy only known settings, rebuild all mounts, networking and publication."""
    source = yaml.safe_load((ROOT / "docker-compose.yml").read_text())["services"]
    if set(source) != INFRA | PROBES.keys():
        raise ValueError("Review the changed service inventory before benchmarking")
    services, overrides = {}, {}
    for override in service_images:
        name, sep, image = override.partition("=")
        if not sep or name not in PROBES or name in {"auth-service", "ride-service"} or name in overrides:
            raise ValueError("Expected a unique auxiliary application service=image")
        overrides[name] = image
    for name, raw in source.items():
        spec = {k: raw[k] for k in ("profiles", "mem_limit", "memswap_limit", "cpus", "command",
                                     "restart", "healthcheck", "depends_on", "environment") if k in raw}
        spec["networks"] = ["private"]
        spec["image"] = raw["image"] if name in INFRA else overrides.get(name, prefix + name + ":latest")
        if name == "auth-service" and auth_image:
            spec["image"] = auth_image
        if name == "ride-service" and ride_image:
            spec["image"] = ride_image
        if not re.fullmatch(r"[a-z0-9][a-zA-Z0-9._:/-]*", spec["image"]):
            raise ValueError("Expected a local image name and tag")
        if name in JAVA and min_spare:
            spec["environment"]["SERVER_TOMCAT_THREADS_MINSPARE"] = str(min_spare)
        services[name] = spec
    services["notification-service"]["environment"]["SMTP_HOST"] = "localhost"
    services["routing-service"]["extra_hosts"] = ["router.project-osrm.org:127.0.0.1",
                                                  "photon.komoot.io:127.0.0.1"]
    services["postgres"]["volumes"] = ["postgres_data:/var/lib/postgresql/data",
                                        f"{ROOT}/DB/init-schemas.sql:/docker-entrypoint-initdb.d/init-schemas.sql:ro",
                                        f"{ROOT}/DB/init-chat.sql:/docker-entrypoint-initdb.d/zz-chat.sql:ro"]
    services["kafka"]["volumes"] = ["kafka_data:/var/lib/kafka/data"]
    services["zookeeper"]["volumes"] = ["zookeeper_data:/var/lib/zookeeper/data", "zookeeper_log:/var/lib/zookeeper/log"]
    services["redis"]["volumes"] = ["redis_data:/data"]
    services["media-service"]["volumes"] = ["media_data:/app/uploads"]
    # Only nginx can reach the publishing bridge. Application containers have no egress.
    services["gateway"].update(networks=["private", "ingress"], ports=["127.0.0.1::80"],
                               volumes=[f"{ROOT}/gateway/nginx.conf:/etc/nginx/nginx.conf:ro"])
    return {"services": services, "volumes": {k: {} for k in sorted(VOLUMES)},
            "networks": {"private": {"internal": True}, "ingress": {"driver": "bridge"}}}


def broker_jit(spec, limited):
    """Change just the compiler tier, keeping GC, CPU and heap limits identical."""
    flag = "-XX:TieredStopAtLevel=1"
    for name in ("zookeeper", "kafka"):
        env = spec["services"][name]["environment"]
        opts = env["KAFKA_JVM_PERFORMANCE_OPTS"].split()
        opts = [v for v in opts if v != flag]
        if limited:
            opts.append(flag)
        env["KAFKA_JVM_PERFORMANCE_OPTS"] = " ".join(opts)


def environment(directory):
    return {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": str(directory),
            "DOCKER_CONFIG": str(directory), "DOCKER_HOST": "unix:///var/run/docker.sock",
            "COMPOSE_DISABLE_ENV_FILE": "1", "EVENT_MIGRATIONS_ENABLED": "true",
            "POSTGRES_PASSWORD": secrets.token_hex(24), "CHAT_DB_PASSWORD": secrets.token_hex(24),
            "JWT_SECRET": secrets.token_hex(32),
            "SMTP_USER": "", "SMTP_PASS": ""}


def check_page(payload, page, title_prefix="Fixture"):
    rows = payload.get("data", [])
    if (payload.get("total") != 100 or payload.get("total_pages") != 5 or
            payload.get("joined_ids") != [] or len(rows) != 20):
        raise ValueError("Unexpected page or membership counts")
    for index, row in enumerate(rows, 20 * page + 1):
        if (row["title"] != f"{title_prefix} {index}" or row["status"] != "PUBLISHED" or
                row["privacy"] != "PUBLIC" or row.get("join_code") is not None or
                row["participant_count"] != 1 or
                [p["sequence_order"] for p in row["waypoints"]] != [0, 1, 2]):
            raise ValueError("Unexpected ride contents or ordering")


def request(port, page=None, title_prefix="Fixture"):
    path = "/health" if page is None else f"/api/v1/rides?paginate=true&limit=20&page={page}"
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=4)
    try:
        start = time.monotonic()
        conn.request("GET", path)
        response = conn.getresponse()
        body = response.read(1 << 20)
        elapsed = (time.monotonic() - start) * 1000
        if response.status != 200:
            raise ValueError(f"Gateway HTTP {response.status}")
        payload = json.loads(body)
        if page is None:
            if payload.get("status") != "UP":
                raise ValueError("Gateway health failed")
        else:
            check_page(payload, page, title_prefix)
        return elapsed
    finally:
        conn.close()


def counter(path, key):
    return int(dict(line.split() for line in path.read_text().splitlines())[key])


def java_metrics(log):
    """Keep only numerical counters from the final HotSpot summary, never service logs."""
    labels = {"Java Heap", "Class", "Thread", "Code", "GC", "Metaspace", "Other",
              "Native Memory Tracking", "Shared class space", "Compiler", "Internal"}
    summary = log.rpartition("Native Memory Tracking:")[2]
    committed = {label: round(int(size) / 2**20, 2) for label, size in re.findall(
        r"(?m)^-\s+([A-Za-z ]+?)\s+\(reserved=\d+, committed=(\d+)\)", summary) if label in labels}
    if not {"Java Heap", "Thread", "Class"} <= committed.keys():
        raise RuntimeError("Missing Java native memory summary. Check HotSpot flags and graceful shutdown")
    pauses = sorted(float(v) for v in re.findall(r"\[gc\s*\]\s+GC\(\d+\) Pause [^\n]*? ([\d.]+)ms", log))
    return {"committed_mib": committed, "gc_pauses": len(pauses),
            "max_pause_ms": max(pauses, default=None),
            "p95_pause_ms": pauses[math.ceil(.95 * len(pauses)) - 1] if pauses else None}


def sample(groups):
    values = {}
    for name, path in groups.items():
        raw = int((path / "memory.current").read_text())
        working = max(0, raw - counter(path / "memory.stat", "inactive_file"))
        values[name] = (working / 2**20, counter(path / "cpu.stat", "usage_usec"))
    return time.monotonic(), values


def summarize(samples, latencies):
    duration = samples[-1][0] - samples[0][0]
    def usage(names):
        memory = [sum(row[n][0] for n in names) for _, row in samples]
        seconds = [sum(b[n][1] - a[n][1] for n in names) / 1e6
                   for (_, a), (_, b) in zip(samples, samples[1:])]
        intervals = [b - a for (a, _), (b, _) in zip(samples, samples[1:])]
        return {"mean_mib": round(statistics.mean(memory), 3), "max_mib": round(max(memory), 3),
                "mean_cores": round(sum(seconds) / duration, 5),
                "max_cores": round(max(t / dt for t, dt in zip(seconds, intervals)), 5)}
    names = samples[0][1]
    report = {"seconds": round(duration, 3), "samples": len(samples), **usage(names),
              "services": {name: usage([name]) for name in names}}
    if latencies:
        ordered = sorted(latencies)
        report.update(checked=len(ordered), p50_ms=round(statistics.median(ordered), 3),
                      p95_ms=round(ordered[math.ceil(.95 * len(ordered)) - 1], 3),
                      cpu_ms_per_page=round(report["mean_cores"] * duration * 1000 / len(ordered), 3))
    return report


def window(groups, seconds, port=None):
    samples, reads = [], []
    rate = 10 if port else 1
    with ThreadPoolExecutor(max_workers=10) as pool:
        start = time.monotonic()
        for tick in range(seconds * rate + 1):
            due = start + tick / rate
            time.sleep(max(0, due - time.monotonic()))
            if tick % rate == 0:
                samples.append(sample(groups))
            if port and tick < seconds * rate:
                if time.monotonic() - due >= .1:
                    raise RuntimeError("Load generator missed a 10 RPS deadline")
                reads.append(pool.submit(request, port, tick % 5))
        if any(not task.done() for task in reads):
            raise RuntimeError("Requests still in flight at the end of the CPU window")
        return summarize(samples, [task.result() for task in reads])


class Stack:
    def __init__(self, directory, spec):
        self.project = "rsbench" + secrets.token_hex(12)
        self.directory = directory
        self.env = environment(directory)
        self.spec = spec
        self.file = directory / "compose.json"
        self.file.write_text(json.dumps(spec))
        self.compose = ["compose", "--env-file", "/dev/null", "-p", self.project, "-f", str(self.file)]

    def docker(self, *args, stdin=None, timeout=45):
        proc = subprocess.run(["docker", *args], input=stdin, text=True, capture_output=True,
                              cwd=self.directory, env=self.env, timeout=timeout)
        if proc.returncode:
            # Avoid sharing provider, connection or credential information from command output.
            raise RuntimeError(f"Docker {args[0]} {args[-1]} failed for {self.project} ({proc.returncode})")
        return proc.stdout.strip()

    def require_fresh(self):
        for kind in ("container", "network", "volume"):
            opts = ["-a"] if kind == "container" else []
            for selector in (f"name={self.project}", f"label=com.docker.compose.project={self.project}"):
                if self.docker(kind, "ls", *opts, "-q", "--filter", selector):
                    raise RuntimeError(f"Refusing to use a nonempty project namespace {self.project}")

    def state(self, names):
        ids = self.docker(*self.compose, "--profile", "full", "ps", "--all", "--quiet").splitlines()
        if len(ids) != len(names):
            raise RuntimeError("Unexpected Compose container count")
        fields = '{{index .Config.Labels "com.docker.compose.service"}} {{.Id}} {{.State.Pid}} ' \
                 '{{.RestartCount}} {{.State.OOMKilled}} {{.Image}} {{with (index .State "Health")}}{{.Status}}{{else}}none{{end}}'
        groups, images = {}, {}
        for line in self.docker("inspect", "--format", fields, *ids).splitlines():
            name, ident, pid, restarts, oom, image, health = line.split()
            if restarts != "0" or oom != "false" or pid == "0" or health not in ("healthy", "none"):
                raise RuntimeError(f"{name} stopped, restarted, unhealthy or OOM-killed "
                                   f"(restarts={restarts}, oom={oom}, health={health}, stopped={pid == '0'})")
            cgroup = Path(f"/proc/{int(pid)}/cgroup").read_text().strip()
            if not cgroup.startswith("0::/") or ident not in cgroup:
                raise RuntimeError(f"Cannot identify a local cgroup v2 for {name}")
            path = Path("/sys/fs/cgroup") / cgroup[4:]
            if counter(path / "memory.events", "oom_kill"):
                raise RuntimeError(f"{name} recorded an OOM kill")
            groups[name], images[name] = path, image
        if groups.keys() != set(names):
            raise RuntimeError("Service set changed during benchmark")
        return groups, images

    def ready(self, names):
        line = self.docker(*self.compose, "port", "gateway", "80")
        if not re.fullmatch(r"127\.0\.0\.1:\d+", line):
            raise RuntimeError("Gateway is not loopback-only")
        port = int(line.split(":")[1])
        deadline = time.monotonic() + 150
        while True:
            try:
                request(port)
                # Kafka starts asynchronously after the ZooKeeper container.
                self.docker(*self.compose, "exec", "-T", "kafka", "bash", "-c",
                            "true </dev/tcp/kafka/29092 && true </dev/tcp/zookeeper/2181")
                for name in sorted(set(names) & PROBES.keys()):
                    if name == "routing-service":
                        # The 30s OSRM monitor reports 503 after egress is disabled.
                        # Record the actual state. Only the routing process is required.
                        status = self.docker(*self.compose, "exec", "-T", "gateway", "sh", "-c",
                            "wget -T 2 -S -O /dev/null http://routing-service:8087/health 2>&1 "
                            "| grep -E 'HTTP/1.[01] (200|503)'")
                        routing = 503 if "503" in status else 200
                    else:
                        self.docker(*self.compose, "exec", "-T", "gateway", "wget", "-q", "-T", "2",
                                    "-O", "/dev/null", f"http://{name}:{PROBES[name]}")
                return port, routing
            except (ValueError, OSError, http.client.HTTPException, RuntimeError) as exc:
                if time.monotonic() >= deadline:
                    raise RuntimeError("Timed out waiting for profile readiness") from exc
                time.sleep(1)

    def measure(self, last, trial):
        report = {"startup_seconds": {}, "windows": {}, "images": {}, "routing_health_http": {},
                  "chat_backend": "absent"}
        names = set()
        for profile, settle in zip(PROFILES, [15, 25, 45]):
            names.update(n for n, s in self.spec["services"].items()
                         if not s.get("profiles") or profile in s["profiles"])
            options = [] if profile == "default" else ["--profile", profile]
            start = time.monotonic()
            self.docker(*self.compose, *options, "up", "-d", "--no-build", "--pull", "never",
                        "--no-recreate", timeout=180)
            port, report["routing_health_http"][profile] = self.ready(names)
            if profile == "live":
                # The ready endpoint requires a working pool. Check the owning
                # database too, rather than inferring persistence from a profile.
                self.docker(*self.compose, "exec", "-T", "postgres", "psql", "-XAt",
                            "-U", "roadsync", "-d", "chat_db", "-c",
                            "SELECT sequence FROM chat_schema.messages LIMIT 0")
                report["chat_backend"] = "postgres"
            report["startup_seconds"][profile] = round(time.monotonic() - start, 3)
            if profile == "default":
                self.docker(*self.compose, "exec", "-T", "postgres", "psql", "-X", "-v", "ON_ERROR_STOP=1",
                            "-U", "roadsync", "-d", "ride_db", stdin=SEED)
                report["cold_ms"] = round(request(port, 0), 3)
                for i in range(5 if trial else 30):
                    request(port, i % 5)
                    time.sleep(.1)
            time.sleep(2 if trial else settle)
            groups, images = self.state(names)
            report["images"].update(images)
            for phase in (["idle"] if profile == "live" else ["idle", "reads"]):
                print(f"{self.project} {profile} {phase}", file=sys.stderr, flush=True)
                report["windows"][profile + "_" + phase] = window(
                    groups, 5 if trial else 30, port if phase == "reads" else None)
                if self.state(names) != (groups, images):
                    raise RuntimeError("Container identity changed")
            if profile == last:
                break
        return report

    def restore_and_rollback(self, previous_image):
        """Exercise only this trial's synthetic Rides DB and two prebuilt images."""
        if not re.fullmatch(r"[a-z0-9][a-zA-Z0-9._:/-]*", previous_image):
            raise ValueError("Expected a local rollback image name and tag")
        names = {n for n, s in self.spec["services"].items() if not s.get("profiles")}
        port, _ = self.ready(names)
        original = self.state(names)[1]["ride-service"]
        previous = self.docker("image", "inspect", "--format", "{{.Id}}", previous_image)
        if original == previous:
            raise ValueError("Rollback requires distinct images")
        db = [*self.compose, "exec", "-T", "postgres"]

        def query(database, sql):
            return self.docker(*db, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
                               "-U", "roadsync", "-d", database, stdin=sql)

        # Compare every fixture row before tagging the isolated copy. Keep the
        # dump inside this short-lived container. Never restore over a source DB.
        start = time.monotonic()
        archive = "/tmp/rides.fixture.dump"
        self.docker(*db, "pg_dump", "-U", "roadsync", "-Fc", "-f", archive, "ride_db")
        self.docker(*db, "createdb", "-U", "roadsync", "-T", "template0", "restored_ride_db")
        self.docker(*db, "pg_restore", "-U", "roadsync", "--single-transaction",
                    "-d", "restored_ride_db", archive)
        seconds = time.monotonic() - start
        for table, count in (("rides", 100), ("ride_participants", 100), ("waypoints", 300)):
            sql = f"SELECT row_to_json(t)::text FROM rides_schema.{table} t ORDER BY 1;"
            rows = query("ride_db", sql)
            if len(rows.splitlines()) != count or rows != query("restored_ride_db", sql):
                raise RuntimeError(f"Restored row mismatch in {table}")
        query("restored_ride_db", "UPDATE rides_schema.rides SET title = replace(title, 'Fixture ', 'Restored ');")
        request(port, 0)
        service = self.spec["services"]["ride-service"]
        service["environment"]["SPRING_DATASOURCE_URL"] = "jdbc:postgresql://postgres:5432/restored_ride_db"
        report = {"dump_and_restore_s": round(seconds, 3), "rows_checked": 500}
        for label, image in (("candidate", original), ("rollback", previous)):
            service["image"] = image
            self.file.write_text(json.dumps(self.spec))
            start = time.monotonic()
            self.docker(*self.compose, "up", "-d", "--no-deps", "--no-build", "--pull", "never",
                        "--force-recreate", "ride-service", timeout=90)
            self.ready(names)
            if self.state(names)[1]["ride-service"] != image:
                raise RuntimeError("Incorrect image after replacement")
            for page in range(5):
                request(port, page, "Restored")
            report[label] = {"image": image, "checked_pages": 5,
                             "replace_and_verify_s": round(time.monotonic() - start, 3)}
        return report

    def diagnose_java(self, names):
        groups, _ = self.state(names)
        services = sorted(JAVA.intersection(names))
        memory = {s: {key: round(counter(groups[s] / "memory.stat", key) / 2**20, 2)
                      for key in ("anon", "file", "inactive_file")} for s in services}
        self.docker(*self.compose, "stop", "--timeout", "30", *services, timeout=90)
        return {s: {"cgroup_mib": memory[s],
                    **java_metrics(self.docker(*self.compose, "logs", "--no-log-prefix", "--no-color", s))}
                for s in services}

    def recreate(self, *names):
        """Replace fixture containers, retaining the isolated project's named volumes."""
        args = [*self.compose, "--profile", "full"]
        def ids():
            return set(self.docker(*args, "ps", "--quiet", *names).splitlines())
        old = ids()
        if len(old) != len(names):
            raise RuntimeError("Fixture must be running before recreation")
        self.docker(*args, "up", "-d", "--no-deps", "--force-recreate", "--no-build",
                    "--pull", "never", *names, timeout=120)
        current = ids()
        if len(current) != len(names) or not old.isdisjoint(current):
            raise RuntimeError("Fixture container replacement did not complete")

    def check_broker_replay(self):
        """Check the durable group offset AND the next record after container replacement."""
        client = ["run", "--rm", "--pull", "never", "--network", self.project + "_private",
                  "--memory", "384m", "--cpus", "1", "--env", "KAFKA_HEAP_OPTS=-Xms32m -Xmx128m",
                  "--entrypoint", "bash", self.spec["services"]["kafka"]["image"], "-ec"]
        produce = ("kafka-console-producer --bootstrap-server kafka:29092 "
                   "--topic rs-replay --producer-property acks=all")
        consume = ("kafka-console-consumer --bootstrap-server kafka:29092 --topic rs-replay "
                   "--group rs-replay-reader --from-beginning --max-messages 1 --timeout-ms 30000 "
                   "--consumer-property enable.auto.commit=true")
        self.docker(*client, f"""
            kafka-topics --bootstrap-server kafka:29092 --create --partitions 1 --replication-factor 1 --topic rs-replay
            echo fixture-1 | {produce}
            [[ "$({consume})" == fixture-1 ]]
            echo fixture-2 | {produce}
            """, timeout=150)
        self.recreate("zookeeper", "kafka")
        names = {n for n, s in self.spec["services"].items() if not s.get("profiles")}
        port, _ = self.ready(names)
        record = self.docker(*client, consume, timeout=75)
        if record != "fixture-2":
            raise RuntimeError("Broker replay lost its committed offset or pending record")
        request(port, 0)
        return {"acknowledged": 2, "replayed": 1, "group_resumed": True,
                "containers_recreated": 2, "gateway_page_verified": True}

    def run(self, profile, trial, rollback_image=None, diagnose=False, verify_broker=False):
        self.require_fresh()
        try:
            if diagnose:
                # Exclude broker startup races from the diagnostic run. The
                # uninstrumented benchmark retains normal Compose ordering.
                self.docker(*self.compose, "up", "-d", "--no-build", "--pull", "never", "zookeeper")
                self.docker(*self.compose, "exec", "-T", "zookeeper", "bash", "-c",
                            "until true </dev/tcp/localhost/2181 2>/dev/null; do sleep 1; done")
            report = self.measure(profile, trial)
            if diagnose:
                report["jvm"] = self.diagnose_java(report["images"])
            if rollback_image:
                report["restore"] = self.restore_and_rollback(rollback_image)
            if verify_broker:
                report["broker_replay"] = self.check_broker_replay()
            return report
        finally:
            self.docker(*self.compose, "--profile", "full", "down", "--volumes", "--timeout", "5", timeout=120)
            self.require_fresh()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--profile", choices=PROFILES, help="Stop after this profile (default full, trial default)")
    parser.add_argument("--trial", action="store_true", help="Smoke check only: five-second windows")
    parser.add_argument("--image-prefix", default="ridersync-")
    parser.add_argument("--auth-image", help="Local auth image used in both arms")
    parser.add_argument("--service-image", action="append", default=[], metavar="SERVICE=IMAGE",
                        help="Select a local auxiliary application image for both arms. Repeat for each service")
    parser.add_argument("--control-ride-image")
    parser.add_argument("--rollback-image", help="Trial only. Restore the disposable Rides database and test this earlier local build")
    parser.add_argument("--diagnose-java", action="store_true", help="Trial only. Record HotSpot native memory and GC statistics")
    parser.add_argument("--verify-broker", action="store_true",
                        help="After sampling, recreate the fixture broker and ZooKeeper and verify replay")
    variant = parser.add_mutually_exclusive_group()
    variant.add_argument("--candidate-ride-image")
    variant.add_argument("--compare-broker-jit", action="store_true",
                         help="Compare normal Kafka/ZooKeeper compilation with C1 only on identical images")
    variant.add_argument("--candidate-min-spare", type=int, choices=[1, 2, 3],
                         help="Override Tomcat's four minimum spare threads in disposable Java containers")
    parser.add_argument("--pairs", type=int, default=1)
    args = parser.parse_args()
    if args.pairs < 1:
        parser.error("Expected at least one pair")
    last = args.profile or ("default" if args.trial else "full")
    if args.rollback_image and (last != "default" or not args.trial or args.candidate_ride_image
                                or args.candidate_min_spare or args.compare_broker_jit or args.pairs != 1):
        parser.error("Use --rollback-image with one default --trial and no paired variant")
    if args.diagnose_java and (not args.trial or args.rollback_image):
        parser.error("Use --diagnose-java only with --trial and without --rollback-image")
    if args.verify_broker and (args.diagnose_java or args.rollback_image):
        parser.error("Run --verify-broker separately from Java diagnostics and Rides rollback")
    variants = [("control", args.control_ride_image, None)]
    if args.candidate_ride_image or args.candidate_min_spare or args.compare_broker_jit:
        variants.append(("candidate", args.candidate_ride_image or args.control_ride_image, args.candidate_min_spare))
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    dirty = bool(subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT))
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    for pair in range(args.pairs):
        for label, image, spare in (variants if pair % 2 == 0 else reversed(variants)):
            with tempfile.TemporaryDirectory(prefix="rsbench-") as directory:
                spec = model(args.image_prefix, image, spare, args.auth_image, args.service_image)
                if args.compare_broker_jit:
                    broker_jit(spec, label == "candidate")
                if args.diagnose_java:
                    for service in JAVA:
                        spec["services"][service]["environment"]["JAVA_OPTS"] = (
                            "-XX:+UnlockDiagnosticVMOptions -XX:NativeMemoryTracking=summary "
                            "-XX:+PrintNMTStatistics -Xlog:gc")
                stack = Stack(Path(directory), spec)
                docker = stack.docker("version", "--format", "{{.Server.Version}}")
                compose = stack.docker("compose", "version", "--short")
                report = stack.run(last, args.trial, args.rollback_image, args.diagnose_java, args.verify_broker)
                if args.compare_broker_jit:
                    report["broker_jit"] = "c1" if label == "candidate" else "normal"
                report.update(revision=revision, dirty=dirty, host=platform.platform(), cpus=os.cpu_count(),
                              docker=docker, compose=compose, pair=pair+1, variant=label, trial=args.trial,
                              min_spare_override=spare, profile=last)
                print(json.dumps(report, sort_keys=True), flush=True)


if __name__ == "__main__":
    main()
