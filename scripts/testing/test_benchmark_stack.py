"""Offline contract checks. No test starts Docker or accesses the network."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.testing import benchmark_stack as bench


class BenchmarkTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.spec = bench.model("ridersync-", None, None)
        self.stack = bench.Stack(self.directory, self.spec)

    def test_isolation_and_profiles(self):
        services = self.spec["services"]
        self.assertEqual([sum(not s.get("profiles") or phase in s["profiles"] for s in services.values())
                          for phase in bench.PROFILES], [10, 13, 17])
        self.assertTrue(self.spec["networks"]["private"]["internal"])
        self.assertEqual(set(self.spec["volumes"]), {"media_data", "redis_data", "postgres_data",
                                                     "kafka_data", "zookeeper_data", "zookeeper_log"})
        self.assertNotEqual(self.stack.env["POSTGRES_PASSWORD"], self.stack.env["CHAT_DB_PASSWORD"])
        self.assertNotIn(self.stack.env["CHAT_DB_PASSWORD"], self.stack.file.read_text())
        for volume in self.spec["volumes"].values():
            self.assertEqual(volume, {})
        for name, service in services.items():
            for unsafe in ("build", "container_name", "env_file", "network_mode", "secrets", "volumes_from"):
                self.assertNotIn(unsafe, service)
            if name != "gateway":
                self.assertNotIn("ports", service)
                self.assertEqual(service["networks"], ["private"])
            else:
                self.assertEqual(service["ports"], ["127.0.0.1::80"])
            for mount in service.get("volumes", []):
                source = mount.split(":")[0]
                if source not in self.spec["volumes"]:
                    self.assertIn(source, {str(bench.ROOT / "DB/init-schemas.sql"),
                                           str(bench.ROOT / "DB/init-chat.sql"),
                                           str(bench.ROOT / "gateway/nginx.conf")})
                    self.assertTrue(mount.endswith(":ro"))
        self.assertEqual(services["notification-service"]["environment"]["SMTP_HOST"], "localhost")
        self.assertEqual(services["ride-service"]["image"], "ridersync-ride-service:latest")

    def test_credentials_and_host_overrides_are_isolated(self):
        with patch.dict(os.environ, {"JWT_SECRET": "outside", "POSTGRES_PASSWORD": "outside",
                                     "DOCKER_HOST": "tcp://outside", "COMPOSE_PROJECT_NAME": "outside",
                                     "SMTP_USER": "outside", "COMPOSE_FILE": "outside"}):
            second = bench.Stack(self.directory, self.spec)
        self.assertNotEqual(self.stack.project, second.project)
        self.assertNotEqual(self.stack.env["JWT_SECRET"], second.env["JWT_SECRET"])
        self.assertNotIn("outside", json.dumps(second.env))
        self.assertNotIn(second.env["POSTGRES_PASSWORD"], second.file.read_text())
        self.assertEqual(second.env["EVENT_MIGRATIONS_ENABLED"], "true")
        self.assertEqual(second.env["DOCKER_HOST"], "unix:///var/run/docker.sock")

    def test_variant_changes_only_chosen_setting(self):
        original = self.spec["services"]
        code = bench.model("ridersync-", "ridersync-render-rides:test", None)["services"]
        self.assertEqual(code["ride-service"].pop("image"), "ridersync-render-rides:test")
        code["ride-service"]["image"] = original["ride-service"]["image"]
        self.assertEqual(code, original)
        tuning = bench.model("ridersync-", None, 1)["services"]
        for name in bench.JAVA:
            self.assertEqual(tuning[name]["environment"].pop("SERVER_TOMCAT_THREADS_MINSPARE"), "1")
        self.assertEqual(tuning, original)

    def test_broker_trial_preserves_heap_limits_and_launch_order(self):
        test = bench.model("ridersync-", None, None)
        bench.broker_jit(test, True)
        bench.broker_jit(test, True)
        for name in ("kafka", "zookeeper"):
            env = test["services"][name]["environment"]
            self.assertEqual(env["KAFKA_JVM_PERFORMANCE_OPTS"].count("-XX:TieredStopAtLevel=1"), 1)
            self.assertEqual(env["KAFKA_HEAP_OPTS"], self.spec["services"][name]["environment"]["KAFKA_HEAP_OPTS"])
        command = test["services"]["kafka"]["command"][2]
        self.assertLess(command.index("/dev/tcp/zookeeper/2181"), command.index("exec /etc/confluent/docker/run"))
        bench.broker_jit(test, False)
        bench.broker_jit(self.spec, False)
        self.assertEqual(test, self.spec)

    def test_auth_override_is_independent_of_trial_arm(self):
        for ride in (None, "ridersync-render-rides:test"):
            services = bench.model("ridersync-", ride, None, "ridersync-render-auth:test")["services"]
            self.assertEqual(services["auth-service"]["image"], "ridersync-render-auth:test")
            self.assertEqual(services["ride-service"]["image"], ride or "ridersync-ride-service:latest")

    def test_auxiliary_image_override_is_limited_to_named_apps(self):
        option = "gps-service=ridersync-render-gps:test"
        spec = bench.model("ridersync-", None, None, service_images=[option])
        self.assertEqual(spec["services"]["gps-service"]["image"], "ridersync-render-gps:test")
        for options in ([option, option], ["ride-service=x"], ["redis=x"], ["gps-service="], ["bad"]):
            with self.subTest(options=options), self.assertRaises(ValueError):
                bench.model("ridersync-", None, None, service_images=options)

    def test_unavailable_routing_recorded_and_remaining_services_probed(self):
        names = {"routing-service", "auth-service", "websocket-service"}
        with patch.object(bench, "request") as request, patch.object(self.stack, "docker", side_effect=[
            "127.0.0.1:12345", "", "", "HTTP/1.1 503 Service Unavailable", ""
        ]) as docker:
            self.assertEqual(self.stack.ready(names), (12345, 503))
        request.assert_called_once_with(12345)
        self.assertEqual(docker.call_args_list[2].args[-1], "http://auth-service:8081/health")
        self.assertEqual(docker.call_args_list[4].args[-1], "http://websocket-service:8084/health/ready")

    def test_cleanup_even_on_startup_failure(self):
        with patch.object(self.stack, "docker", return_value="") as docker, \
                patch.object(self.stack, "measure", side_effect=RuntimeError("test")):
            with self.assertRaisesRegex(RuntimeError, "test"):
                self.stack.run("default", True)
        cleanup = [call.args for call in docker.call_args_list if "down" in call.args]
        self.assertEqual(len(cleanup), 1)
        self.assertIn(self.stack.project, cleanup[0])
        self.assertIn("--volumes", cleanup[0])
        self.assertNotIn("--remove-orphans", cleanup[0])

    def test_collision_never_starts_or_cleans_up(self):
        with patch.object(self.stack, "docker", side_effect=["", "", "", "", "", "old-volume"]) as docker:
            with self.assertRaisesRegex(RuntimeError, "nonempty"):
                self.stack.run("default", True)
        self.assertTrue(all("ls" in c.args for c in docker.call_args_list))

    def test_restore_refuses_same_image_and_stops_before_switch_on_mismatch(self):
        with patch.object(self.stack, "ready", return_value=(12345, 503)), \
                patch.object(self.stack, "state", return_value=({}, {"ride-service": "new"})), \
                patch.object(self.stack, "docker", return_value="new") as docker:
            with self.assertRaisesRegex(ValueError, "distinct images"):
                self.stack.restore_and_rollback("example:latest")
            docker.return_value = "old"
            with self.assertRaisesRegex(RuntimeError, "row mismatch"):
                self.stack.restore_and_rollback("example:old")
            self.assertFalse(any("up" in c.args for c in docker.call_args_list))
            restore = next(c.args for c in docker.call_args_list if "pg_restore" in c.args)
            self.assertIn("restored_ride_db", restore)
            self.assertNotIn("ride_db", restore)
            self.assertIn("--single-transaction", restore)

    def test_rejects_unexpected_socket_and_restarts(self):
        with patch.object(self.stack, "docker", return_value="0.0.0.0:12345"):
            with self.assertRaisesRegex(RuntimeError, "loopback"):
                self.stack.ready({"gateway"})
        with patch.object(self.stack, "docker", side_effect=["abc", "gateway abc 17 1 false img none"]):
            with self.assertRaisesRegex(RuntimeError, "restarted"):
                self.stack.state({"gateway"})

    def test_sample_working_set_and_delta_cpu(self):
        (self.directory / "memory.current").write_text(str(3 << 20))
        (self.directory / "memory.stat").write_text("active_file 123\ninactive_file 1048576\n")
        (self.directory / "cpu.stat").write_text("usage_usec 123456\nuser_usec 4\n")
        _, values = bench.sample({"a": self.directory})
        self.assertEqual(values["a"], (2, 123456))
        report = bench.summarize([(0, {"a": (10, 10), "b": (2, 0)}),
                                  (1, {"a": (12, 250010), "b": (1, 250000)}),
                                  (3, {"a": (10, 500010), "b": (3, 250000)})], list(range(1, 21)))
        self.assertEqual((report["mean_cores"], report["max_cores"]), (.25, .5))
        self.assertEqual((report["max_mib"], report["p95_ms"]), (13, 19))
        self.assertEqual(report["cpu_ms_per_page"], 37.5)

    def test_java_metrics_keep_only_final_numeric_summary(self):
        raw = """irrelevant log line
[0.157s][info][gc] GC(0) Pause Young (Allocation Failure) 64M->9M(128M) 3.125ms
[1.380s][info][gc] GC(1) Pause Full (Metadata GC Threshold) 15M->7M(128M) 4.5ms
Native Memory Tracking:
-    Java Heap (reserved=134217728, committed=67108864)
-        Class (reserved=10485760, committed=1048576)
-       Thread (reserved=10485760, committed=2097152)
"""
        self.assertEqual(bench.java_metrics(raw), {
            "committed_mib": {"Java Heap": 64, "Class": 1, "Thread": 2},
            "gc_pauses": 2, "max_pause_ms": 4.5, "p95_pause_ms": 4.5})
        with self.assertRaisesRegex(RuntimeError, "Missing Java"):
            bench.java_metrics(raw.split("Native Memory Tracking:")[0])

    def test_broker_replay_controls_only_the_disposable_project(self):
        with patch.object(self.stack, "ready", return_value=(12345, 503)), \
                patch.object(self.stack, "docker", side_effect=["", "a\nb", "", "c\nd", "fixture-2"]) as docker, \
                patch.object(bench, "request") as request:
            self.assertEqual(self.stack.check_broker_replay()["replayed"], 1)
            request.assert_called_once_with(12345, 0)
            producer, _, restart, _, consumer = [c.args for c in docker.call_args_list]
            for command in (producer, consumer):
                self.assertIn(self.stack.project + "_private", command)
                self.assertIn("never", command)
                self.assertIn("--rm", command)
            self.assertIn("acks=all", producer[-1])
            self.assertIn(self.stack.project, restart)
            self.assertEqual(restart[-1], "kafka")
            self.assertIn("--force-recreate", restart)
            self.assertIn("zookeeper", restart)
            self.assertIn("--group rs-replay-reader", consumer[-1])
        with patch.object(self.stack, "ready", return_value=(12345, 503)), \
                patch.object(self.stack, "docker", side_effect=["", "a\nb", "", "c\nd", "fixture-1"]):
            with self.assertRaisesRegex(RuntimeError, "replay"):
                self.stack.check_broker_replay()

    def test_response_contract_catches_wrong_page_and_hidden_fields(self):
        payload = {"total": 100, "total_pages": 5, "joined_ids": [],
                   "data": [{"title": f"Fixture {n}", "status": "PUBLISHED", "privacy": "PUBLIC",
                             "participant_count": 1, "waypoints": [{"sequence_order": i} for i in range(3)]}
                            for n in range(21, 41)]}
        bench.check_page(payload, 1)
        with self.assertRaises(ValueError):
            bench.check_page(payload, 1, "Restored")
        with self.assertRaises(ValueError):
            bench.check_page(payload, 0)
        payload["data"][0]["join_code"] = "unexpected"
        with self.assertRaises(ValueError):
            bench.check_page(payload, 1)


if __name__ == "__main__":
    unittest.main()
