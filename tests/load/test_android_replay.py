"""Check offline Android evidence rules without attaching a phone."""
import contextlib
import io
import unittest

from android_replay.results import METRICS, validated


class AndroidReplayTest(unittest.TestCase):
    def setUp(self):
        self.rows = []
        for run, arm in enumerate(["before", "after", "after", "before", "before", "after"]):
            for phase in ("stationary", "moving"):
                self.rows.append(dict.fromkeys(METRICS, 0) | {
                    "arm": arm, "run": run, "phase": phase, "wall_ms": 30000,
                    "power": [{"plug": 0, "charge": 50000 - i} for i in range(32)],
                    "pss_kib": [75000] * 6, "fixes": 3000, "streams": 1,
                    "motion_frames": 300 if phase == "moving" else 0,
                })
        self.rows.append({"done": True, "smoke": False})

    def test_exclusion_is_explicit_and_always_paired(self):
        self.rows[0]["streams"] = 2
        with self.assertRaisesRegex(ValueError, "stream restarted"):
            validated(self.rows)
        with contextlib.redirect_stderr(io.StringIO()) as warning:
            result = validated(self.rows, complete_pairs=True)
        self.assertIn("pairs [1]", warning.getvalue())
        self.assertEqual([r["pair"] for r in result], [2] * 4 + [3] * 4)

    def test_exclusions_cannot_hide_bad_frames_or_truncated_run(self):
        self.rows[3]["motion_frames"] = 299
        with self.assertRaisesRegex(ValueError, "marker"):
            validated(self.rows, complete_pairs=True)
        with self.assertRaisesRegex(ValueError, "six-arm"):
            validated(self.rows[:-1], complete_pairs=True)

    def test_charging_or_unavailable_counter_is_never_a_saving(self):
        self.rows[0]["power"][10]["plug"] = 1
        self.rows[1]["power"][10]["charge"] = -1
        self.rows[2]["power"][-1]["charge"] = 51000
        self.rows[3]["device"] = "unexpected"
        result = validated(self.rows)
        self.assertEqual([r["charge_delta_uah"] for r in result[:4]], [None, None, None, 31])
        self.assertNotIn("device", result[3])
        self.assertNotIn("power", result[3])
