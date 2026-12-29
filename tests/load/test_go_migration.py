"""Checks that protect paired evidence and isolate the database/runtime switches."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from compare_migration import compare
from go_migration import ORDER, model
from migration_contract import schema_differences


def report(arm):
    sample = dict(mean_mib=10, mean_cores=.4, samples=10, peer_p95_ms=4, peer_p99_ms=5,
                  services={s+"-service": dict(mean_mib=1) for s in ORDER})
    return dict(images={str(i): "fixed" for i in range(17)}, revision="test", arm=arm,
                mounted_sha256={"chat-service": "fixed", "ride-service": arm},
                idle=sample, reads=dict(sample, p95_ms=3, checked=100),
                live=dict(sample, uploads=5, deliveries=20, chat_denied_after_removal=True),
                mixed=dict(sample, requests=15, journey_p95_ms=8, journey_p99_ms=9),
                contracts=dict(revoked_denied=True), start_seconds=20)


class MigrationTests(TestCase):
    def test_stages_keep_services_and_mount_only_one_writer(self):
        with TemporaryDirectory() as temp:
            out = Path(temp)
            for name in (*ORDER, "gps", "websocket", "chat", "routing", "media"):
                (out / name).touch()
                if name in ORDER:
                    path = out / "base/services" / (name+"-service") / "target"
                    path.mkdir(parents=True)
                    (path / (name+"-service-1.0.0.jar")).touch()
            for stage in range(4):
                spec, _ = model(out, ORDER[:stage])
                services = spec["services"]
                self.assertEqual(len(services), 17)
                self.assertTrue(spec["networks"]["private"]["internal"])
                self.assertEqual(services["gateway"]["ports"], ["127.0.0.1::80"])
                for name in ORDER:
                    service = services[name+"-service"]
                    self.assertEqual(len(service["volumes"]), 1)
                    mount = service["volumes"][0]
                    self.assertTrue(mount["read_only"])
                    self.assertEqual(mount["target"], "/service" if name in ORDER[:stage] else "/app/app.jar")

    def test_pairing_and_extended_samples(self):
        rows = list(map(report, ("java", "go", "go", "java")))
        for row in rows[2:]:
            row["extended"] = dict(row["live"], uploads=20, deliveries=80)
        result = {r[0]: r[-1] for r in compare(rows)}
        self.assertEqual(result["live cores"], "0/2")
        self.assertEqual(result["Warm live cores"], "0/1")
        for invalid in (rows[:1], rows[1:3], rows[:2]+rows[:2]):
            with self.assertRaises(ValueError):
                list(compare(invalid))
        rows[-1].pop("extended")
        with self.assertRaisesRegex(ValueError, "same measurement"):
            list(compare(rows))

    def test_drift_and_delivery_loss(self):
        a, b = report("java"), report("go")
        b["live"]["deliveries"] -= 1
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            list(compare([a, b]))
        b = report("go")
        b["mounted_sha256"]["chat-service"] = "other"
        with self.assertRaisesRegex(ValueError, "changed"):
            list(compare([a, b]))

    def test_schema_diff_only_names_fields(self):
        before = {"data": [{"id": "str", "price": "number"}]}
        after = {"data": [{"price": "str"}]}
        self.assertEqual(list(schema_differences(before, after)), ["data[].id missing", "data[].price type changed"])
