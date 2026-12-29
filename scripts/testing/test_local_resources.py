"""Check the actual Compose model, including optional local features."""
import json
import os
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def services(*options):
    config = subprocess.check_output(
        ["docker", "compose", "--env-file", ".env.example", *options, "config", "--format", "json"],
        cwd=ROOT,
        env={**os.environ, "COMPOSE_PROFILES": "", "COMPOSE_FILE": "docker-compose.yml"},
    )
    return json.loads(config)["services"]


class LocalResourceTests(unittest.TestCase):
    def test_authority_and_legacy_telemetry_dependencies(self):
        current = services("--profile", "live")
        legacy = services("-f", "docker-compose.yml", "-f", "docker-compose.legacy-telemetry.yml",
                          "--profile", "live")
        for name in ("gps-service", "websocket-service"):
            self.assertNotIn("kafka", current[name]["depends_on"])
            self.assertIn("kafka", legacy[name]["depends_on"])
            self.assertEqual(current[name]["depends_on"]["redis"]["condition"], "service_healthy")
        for name in ("gps-service", "websocket-service", "auth-service", "ride-service"):
            self.assertEqual(legacy[name]["environment"]["REALTIME_AUTHORITY_ENABLED"], "false")

    def test_durable_stores_have_distinct_mounts(self):
        live = services("--profile", "live")
        self.assertEqual(live["chat-service"]["depends_on"]["postgres"]["condition"], "service_healthy")
        self.assertIn("@postgres:5432/chat_db", live["chat-service"]["environment"]["DB_URL"])
        self.assertEqual({v["target"]: v["source"] for name in ("kafka", "zookeeper")
                          for v in live[name]["volumes"] if v["type"] == "volume"},
                         {"/var/lib/kafka/data": "kafka_data",
                          "/var/lib/zookeeper/data": "zookeeper_data",
                          "/var/lib/zookeeper/log": "zookeeper_log"})

    def test_default_starts_account_and_ride_workflows(self):
        self.assertEqual(set(services()), {
            "postgres", "redis", "zookeeper", "kafka", "gateway", "frontend",
            "auth-service", "ride-service", "routing-service", "notification-service",
        })

    def test_each_profile_adds_only_its_own_services(self):
        core = set(services())
        profiles = {
            "live": {"gps-service", "websocket-service", "chat-service"},
            "events": {"event-service"},
            "rentals": {"rental-service"},
            "media": {"media-service"},
            "ai": {"ai-service"},
        }
        for name, optional in profiles.items():
            with self.subTest(profile=name):
                self.assertEqual(set(services("--profile", name)), core | optional)

    def test_full_stack_limits_memory_swap_and_cpu(self):
        full = services("--profile", "full")
        optional = set(full) - set(services())
        self.assertEqual(optional, {
            "gps-service", "websocket-service", "chat-service", "ai-service",
            "media-service", "rental-service", "event-service",
        })
        for name, config in full.items():
            with self.subTest(service=name):
                self.assertGreater(int(config["mem_limit"]), 0)
                self.assertEqual(config["mem_limit"], config["memswap_limit"])
                self.assertGreater(float(config["cpus"]), 0)
                self.assertLessEqual(float(config["cpus"]), 1)


if __name__ == "__main__":
    unittest.main()
