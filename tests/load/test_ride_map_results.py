import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from ride_map_results import compare, freeze, load


def dataset(path, phase, sample_count=4, waypoint=1200):
    path.mkdir()
    env = dict(phase=phase, samples=sample_count, windowMs=60000, riders=10, profileDelayMs=0,
               revision="fixture", sourceSha256="fixture", browser="Chromium", cpu="fixture", node="22", jdk="21", runId=path.name,
               network={"latency": 80}, concurrency=1, cache="cold", server="fixture")
    (path / "environment.json").write_text(json.dumps(env))
    modes = ["baseline"] if phase == "calibrate" else ["baseline", "rest", "graphql"]
    with (path / "sessions.jsonl").open("w") as out:
        for batch in (1, 2):
            for i in range(sample_count):
                for mode in modes:
                    print(json.dumps(dict(batch=batch, mode=mode, index=i, waypointMs=waypoint if mode == "baseline" else 800,
                                          rosterMs=400, bytes=500, requests=5, sql=4, profileBatches=1,
                                          rosterReads=12, maxRosterGapMs=5200, errors=0, browserErrors=0)), file=out)


class PilotResultTest(unittest.TestCase):
    def test_unchanged_map_still_needs_an_initial_read_and_every_poll(self):
        with tempfile.TemporaryDirectory() as d:
            base, trial = Path(d) / "base", Path(d) / "trial"
            for path, phase in ((base, "calibrate"), (trial, "compare")):
                dataset(path, phase, 100)
                manifest = path / "environment.json"
                manifest.write_text(json.dumps({**json.loads(manifest.read_text()), "conditionalGraphQL": True}))
                sessions = path / "sessions.jsonl"
                rows = [json.loads(line) for line in sessions.read_text().splitlines()]
                for row in rows:
                    row["unchangedReads"] = 11 if row["mode"] == "graphql" else 0
                sessions.write_text("\n".join(map(json.dumps, rows)))
            frozen = freeze(base, 150)
            graph = next(r for r in rows if r["mode"] == "graphql")
            for checks, expected in [(11, "local performance threshold met"), (0, "guardrail failed")]:
                graph["unchangedReads"] = checks
                sessions.write_text("\n".join(map(json.dumps, rows)))
                with patch("ride_map_results.interval", return_value=[380, 420]):
                    self.assertEqual(compare(frozen, trial)["runs"][2]["assessment"], expected)
            graph["unchangedReads"] = 12
            sessions.write_text("\n".join(map(json.dumps, rows)))
            with self.assertRaisesRegex(ValueError, "unchanged"):
                load(trial)

    def test_both_batches_and_correctness_evidence_are_required(self):
        with tempfile.TemporaryDirectory() as d:
            base, trial = Path(d) / "base", Path(d) / "trial"
            dataset(base, "calibrate", 100)
            dataset(trial, "compare", 100)
            frozen = freeze(base, 150)
            work = {str(n): {op: {"sql": 4, "profileBatches": 1} for op in ("mapRest", "mapGraphQL")}
                    for n in (2, 10, 50)}
            (trial / "service-work.json").write_text(json.dumps(work))
            with patch("ride_map_results.interval", return_value=[380, 420]):
                self.assertEqual(compare(frozen, trial)["eligible_for_staging"], [])
                removal = [{"mode": m, "removalToBlockedMs": 5000} for m in ("baseline", "rest", "graphql")]
                (trial / "revocation.json").write_text(json.dumps(removal))
                self.assertEqual(compare(frozen, trial)["eligible_for_staging"], ["rest", "graphql"])
                sessions = trial / "sessions.jsonl"
                rows = [json.loads(line) for line in sessions.read_text().splitlines()]
                for row in rows:
                    if row["batch"] == 2 and row["mode"] == "graphql":
                        row["rosterMs"] = 500
                sessions.write_text("\n".join(map(json.dumps, rows)))
                self.assertEqual(compare(frozen, trial)["eligible_for_staging"], ["rest"])

    def test_calibration_and_small_comparison(self):
        with tempfile.TemporaryDirectory() as d:
            base, trial = Path(d) / "base", Path(d) / "trial"
            dataset(base, "calibrate")
            dataset(trial, "compare")
            frozen = freeze(base, 150)
            self.assertEqual(frozen["target_p95_ms"], 960)
            report = compare(frozen, trial)
            self.assertEqual(report["scope"], "diagnostic only")
            self.assertEqual(report["runs"][1]["p95_saving_interval_ms"], [400, 400])
            self.assertEqual(report["runs"][1]["assessment"], "insufficient primary samples")
            with self.assertRaisesRegex(ValueError, "independently"):
                compare(frozen, trial, trial)
            sessions = trial / "sessions.jsonl"
            rows = [json.loads(line) for line in sessions.read_text().splitlines()]
            rows[1]["rosterMs"] = None
            sessions.write_text("\n".join(map(json.dumps, rows)))
            self.assertEqual(compare(frozen, trial)["runs"][1]["assessment"], "guardrail failed")
            frozen["environment"]["sourceSha256"] = "another revision"
            with self.assertRaisesRegex(ValueError, "matching workload"):
                compare(frozen, trial)

    def test_rejects_duplicate_and_missing_opens(self):
        with tempfile.TemporaryDirectory() as d:
            base = Path(d) / "base"
            dataset(base, "calibrate")
            sessions = base / "sessions.jsonl"
            rows = sessions.read_text().splitlines()
            rows[-1] = rows[0]
            sessions.write_text("\n".join(rows))
            with self.assertRaisesRegex(ValueError, "duplicate"):
                load(base)
