import json
import subprocess
import sys
import unittest
from pathlib import Path

from scripts.live_scaling import CapacityObserver, Policy, plan

NOW = 10000


def ride(key="one", **values):
    return dict({"key": key, "state": "active", "live": 0, "predicted": 100,
                 "arrivals_per_min": 0, "refused": 0}, **values)


def sample(*rides, **values):
    return dict({"active": 2, "ready": 2, "empty_ready": 0, "sampled_at": NOW,
                 "complete": True, "rides": list(rides)}, **values)


class ScalingTests(unittest.TestCase):
    def test_sequence_resets_cooldown_and_limits_drains(self):
        observer = CapacityObserver(Policy(cooldown_s=60))

        def tick(second, **updates):
            s = sample(active=6, ready=6, empty_ready=3, surplus_since=0, sampled_at=NOW + second)
            s.update(updates)
            return observer.observe(s, NOW + second)

        self.assertEqual(tick(0)["surplus_seconds"], 0)
        self.assertEqual(tick(30)["surplus_seconds"], 30)
        self.assertEqual(tick(30)["reason"], "out_of_order")
        self.assertEqual(tick(60)["surplus_seconds"], 0)
        self.assertEqual(tick(100)["surplus_seconds"], 0)
        self.assertEqual(tick(120, complete=False)["reason"], "untrusted_sample")
        self.assertEqual(tick(140)["surplus_seconds"], 0)
        self.assertEqual(tick(160, ready=5)["reason"], "await_readiness")
        self.assertEqual(tick(180)["surplus_seconds"], 0)
        self.assertEqual(tick(210)["surplus_seconds"], 30)
        self.assertEqual(tick(240)["target"], 5)
        self.assertEqual(tick(250)["target"], 6)
        self.assertEqual(tick(270, active=5, ready=5)["surplus_seconds"], 0)

    def test_peak_sequence_with_late_rides_and_refusals(self):
        obs = CapacityObserver()
        rides = [ride(str(i), state="scheduled", starts_at=NOW+310) for i in range(10)]
        self.assertEqual(obs.observe(sample(*rides), NOW)["target"], 2)
        self.assertEqual(obs.observe(sample(*rides, sampled_at=NOW+10), NOW+10)["target"], 6)
        current = sample(*rides, active=6, ready=5, sampled_at=NOW+30)
        self.assertEqual(obs.observe(current, NOW+30)["ready_deficit"], 1)
        rides[0].update(live=100, refused=3)
        current.update(ready=6, sampled_at=NOW+60)
        self.assertEqual(obs.observe(current, NOW+60)["target"], 7)
        current.update(sampled_at=NOW+90)
        self.assertEqual(obs.observe(current, NOW+150)["reason"], "untrusted_sample")

    def test_replay_uses_observation_age_and_ignores_supplied_surplus(self):
        inputs = [sample(active=4, ready=4, empty_ready=2, sampled_at=NOW+i,
                         observed_at=NOW+i, surplus_since=0) for i in (0, 30, 60)]
        out = subprocess.run([sys.executable, "scripts/live_scaling.py", "-", "--replay", "--cooldown-s", "60"],
                             text=True, input="".join(json.dumps(s)+"\n" for s in inputs),
                             check=True, capture_output=True)
        self.assertEqual([json.loads(line)["target"] for line in out.stdout.splitlines()], [4, 4, 3])

    def test_peak_and_one_failure(self):
        rides = [ride(str(i), live=100) for i in range(10)]
        peak = plan(sample(*rides), NOW)
        self.assertEqual((peak["forecast"], peak["target"], peak["ready_deficit"]), (1000, 6, 4))
        running = plan(sample(*rides, active=6, ready=6), NOW)
        self.assertEqual(running["surviving_slots"], 1020)
        self.assertEqual(running["action"], "hold")
        starting = plan(sample(*rides, active=6, ready=5), NOW)
        self.assertEqual((starting["target"], starting["ready_deficit"]), (6, 1))
        self.assertEqual(starting["reason"], "await_readiness")

    def test_per_ride_and_total_round_down_before_aggregation(self):
        self.assertEqual(plan(sample(ride(predicted=102)), NOW)["target"], 2)
        self.assertEqual(plan(sample(ride(predicted=103)), NOW)["target"], 3)
        self.assertEqual(plan(sample(ride(), ride("two"), ride("three", predicted=4)), NOW)["target"], 2)
        self.assertEqual(plan(sample(ride(), ride("two"), ride("three", predicted=5)), NOW)["target"], 3)
        self.assertEqual(plan(sample(active=0, ready=0), NOW)["target"], 2)

    def test_combine_per_ride_before_summing(self):
        s = sample(ride(live=90, predicted=50), ride("two", live=10, predicted=100))
        self.assertEqual(plan(s, NOW)["forecast"], 190)

    def test_horizon_covers_startup_and_late_grace(self):
        for start, expected in [(121, 0), (120, 100), (0, 100), (-900, 100), (-901, 0)]:
            with self.subTest(start=start):
                s = sample(ride(state="scheduled", starts_at=NOW + start))
                self.assertEqual(plan(s, NOW, Policy(horizon_s=30))["forecast"], expected)
        s = sample(ride(state="scheduled", starts_at=NOW - 901, live=5))
        self.assertEqual(plan(s, NOW)["forecast"], 100)

    def test_immediate_cancelled_ended_and_actual_sockets(self):
        s = sample(ride(state="immediate"), ride("two", state="cancelled", live=3, refused=7),
                   ride("three", state="ended", live=1, arrivals_per_min=20))
        result = plan(s, NOW)
        self.assertEqual((result["forecast"], result["refused"]), (104, 0))

    def test_arrivals_during_startup_and_sample_lag(self):
        s = sample(ride(live=90, arrivals_per_min=6), sampled_at=NOW-1)
        self.assertEqual(plan(s, NOW)["forecast"], 103)
        self.assertEqual(plan(s, NOW)["target"], 3)

    def test_refusals_prompt_one_probe_even_below_aggregate_limit(self):
        s = sample(ride(live=5, refused=2))
        self.assertEqual(plan(s, NOW)["target"], 3)
        s["active"] = 3
        self.assertEqual(plan(s, NOW)["reason"], "await_readiness")

    def test_drain_one_only_after_observed_surplus_and_an_empty_ready_replica(self):
        s = sample(active=6, ready=6, empty_ready=5)
        self.assertEqual(plan(s, NOW)["reason"], "cooldown")
        s["surplus_since"] = NOW-599
        self.assertEqual(plan(s, NOW)["target"], 6)
        s["surplus_since"] = NOW-600
        self.assertEqual(plan(s, NOW)["target"], 5)
        s["empty_ready"] = 0
        self.assertEqual(plan(s, NOW)["reason"], "no_empty_replica")

    def test_stale_future_and_incomplete_samples_never_drain(self):
        for override in ({"sampled_at": NOW-31}, {"sampled_at": NOW+1}, {"complete": False}):
            with self.subTest(override=override):
                s = sample(active=5, ready=5, empty_ready=5, surplus_since=0, **override)
                result = plan(s, NOW)
                self.assertEqual((result["reason"], result["target"]), ("untrusted_sample", 5))
                self.assertNotIn("forecast", result)

    def test_invalid_evidence_rejected(self):
        for bad in (sample(ride(), ride()), sample(ride(live=-1)), sample(ride(predicted=True)),
                    sample(ride(state="scheduled")), sample(ready=3), sample(empty_ready=3)):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                plan(bad, NOW)

    def test_cli_is_dry_run_and_emits_only_aggregates(self):
        script = Path(__file__).resolve().parents[1] / "live_scaling.py"
        output = subprocess.check_output([sys.executable, script, "-", "--now", str(NOW)],
                                         input=json.dumps(sample(ride("private-key"))), text=True)
        self.assertTrue(json.loads(output)["dry_run"])
        self.assertNotIn("private-key", output)


def fleet(counts, *rides, empty=None, ready=None, **kwargs):
    empty = empty or [0] * len(counts)
    ready = ready or counts
    return sample(*rides, active=sum(counts), ready=sum(ready), empty_ready=sum(empty),
                  domains=[dict(active=a, ready=r, empty_ready=e) for a,r,e in zip(counts,ready,empty)],
                  **kwargs)


class DomainTests(unittest.TestCase):
    def setUp(self):
        self.peak = [ride(str(i), live=100) for i in range(10)]

    def test_largest_host_loss_and_reconnect_budget(self):
        for counts, slots, target in [([2,2,2],816,8), ([1]*6,1020,6),
                                      ([3,3,2],1020,8), ([3,3,3],1224,9), ([5,5],1020,10)]:
            result = plan(fleet(counts, *self.peak), NOW)
            self.assertEqual(result["failure_scope"], "domain")
            self.assertEqual(result["surviving_slots"], slots)
            self.assertEqual(result["target"], target)
        result = plan(fleet([3,3,2], *self.peak), NOW, Policy(overlap_pct=5))
        self.assertEqual((result["forecast"],result["target"],result["extra_overlap_slots"]),
                         (1050,9,50))
        self.assertEqual(result["action"],"scale_up")

    def test_reconnect_streams_are_not_double_counted(self):
        result = plan(fleet([2,2], ride(live=105, overlap=5)), NOW, Policy(overlap_pct=5))
        self.assertEqual((result["live"],result["forecast"],result["extra_overlap_slots"]),
                         (105,105,0))
        self.assertEqual(result["surviving_ride_slots"],204)
        self.assertEqual(result["required"],4)
        result = plan(fleet([1,1], ride(live=107, overlap=7)), NOW, Policy(overlap_pct=5))
        self.assertEqual((result["forecast"],result["target"]), (107,4))

    def test_prewarm_counts_announced_hosts_and_starters(self):
        demand = [ride(str(i), state="scheduled", starts_at=NOW+180) for i in range(10)]
        result = plan(fleet([1,1,0], *demand), NOW, Policy(overlap_pct=5))
        self.assertEqual(result["target"],9)
        waiting = plan(fleet([3,3,3], *demand, ready=[3,2,1]), NOW, Policy(overlap_pct=5))
        self.assertEqual((waiting["surviving_slots"], waiting["ready_deficit"]), (612,3))
        self.assertEqual(waiting["reason"],"await_readiness")
        skewed = plan(fleet([5,2,2], *demand), NOW)
        self.assertEqual(skewed["target"],10)
        self.assertEqual(skewed["surviving_slots"],816)

    def test_restrict_drain_to_safe_empty_domains(self):
        for empty in ([0,1,0],[1,0,0]):
            row = plan(fleet([4,3,2], *self.peak, empty=empty, surplus_since=0), NOW)
            if empty[0]:
                self.assertEqual((row["action"], row["drain_domain_index"]), ("drain_one",0))
            else:
                self.assertEqual(row["reason"],"unsafe_drain")
                self.assertNotIn("drain_domain_index",row)
        row = plan(fleet([3,3,3], *self.peak, empty=[1,0,0], surplus_since=0), NOW,
                   Policy(overlap_pct=5))
        self.assertEqual((row["action"],row["target"]),("hold",9))

    def test_topology_change_restarts_cooldown(self):
        obs = CapacityObserver(Policy(cooldown_s=60))
        for offset, counts, surplus in [(0,[4,2,2],0), (30,[4,2,2],30), (60,[3,3,2],0)]:
            sample = fleet(counts,empty=[1,0,0],sampled_at=NOW+offset)
            self.assertEqual(obs.observe(sample,NOW+offset)["surplus_seconds"],surplus)

    def test_incomplete_invalid_and_single_domain(self):
        row = plan(fleet([9], *self.peak),NOW)
        self.assertEqual((row["reason"],row["surviving_slots"]), ("need_another_domain",0))
        for invalid in (sample(domains=None), sample(domains=[]), sample(domains=[{}]),
                        sample(domains=fleet([2,2])["domains"]), sample(ride(live=2,overlap=3)),
                        sample(domains=[dict(active=2,ready=2,empty_ready=3)])):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                plan(invalid,NOW)
        with self.assertRaises(ValueError):
            plan(sample(), NOW, Policy(overlap_pct=101))


if __name__ == "__main__":
    unittest.main()
