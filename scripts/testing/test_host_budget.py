import unittest
from types import SimpleNamespace

from scripts.testing.host_budget import interval, summarize


def point(ticks, free, out):
    return dict(cpu=ticks, swap={"pswpin": 0, "pswpout": out}, available_kib=1024,
                memory_kib=4096, disk=SimpleNamespace(total=8 << 20, used=(8-free) << 20,
                                                     free=free << 20))


class HostBudgetTests(unittest.TestCase):
    def test_report_requires_a_full_day_and_checks_sustained_cpu(self):
        def row(seconds, busy):
            return dict(elapsed_s=seconds, cpu_busy_pct=busy, available_pct=25,
                        free_disk_pct=30, disk_growth_mib=1, swap_in_pages=0, swap_out_pages=0)
        samples = [row(s, 50) for s in range(60, 86401, 60)]
        samples[0]["cpu_busy_pct"] = 100
        report = summarize(samples)
        self.assertEqual(report["concerns"], [])
        self.assertEqual(report["max_five_minute_cpu_pct"], 60)
        for entry in samples[-5:]:
            entry["cpu_busy_pct"] = 70
        self.assertEqual(summarize(samples)["concerns"], ["sustained_cpu"])
        self.assertEqual(summarize(samples[:3])["concerns"], ["incomplete_day"])
        with self.assertRaises(ValueError):
            summarize(samples[1:])

    def test_report_weights_partial_intervals_and_exposes_pressure(self):
        rows = [dict(elapsed_s=s, cpu_busy_pct=100 if s == 60 else 30, available_pct=24,
                     free_disk_pct=19, disk_growth_mib=-1, swap_in_pages=0, swap_out_pages=1)
                for s in (60, 120, 180, 240, 295, 330)]
        report = summarize(rows)
        self.assertEqual(report["max_five_minute_cpu_pct"], 37)
        self.assertEqual(report["concerns"],
                         ["incomplete_day", "memory_headroom", "disk_headroom", "swap_activity"])

    def test_activity_pressure_and_growth_are_distinct(self):
        before = point([0] * 8, 4, 100)
        after = point([20, 0, 7, 60, 6, 1, 2, 4], 3, 103)
        self.assertEqual(interval(before, after), dict(cpu_busy_pct=30, iowait_pct=6, steal_pct=4,
                         available_mib=1, available_pct=25, free_disk_mib=3, free_disk_pct=37.5,
                         disk_growth_mib=1, swap_in_pages=0, swap_out_pages=3))

    def test_counter_reset_cannot_count_as_a_saving(self):
        baseline = point([1] * 8, 3, 2)
        for test in [point([0] * 8, 3, 2), point([2] * 8, 3, 1)]:
            with self.assertRaises(ValueError):
                interval(baseline, test)
