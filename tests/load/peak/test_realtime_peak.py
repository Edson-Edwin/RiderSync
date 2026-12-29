"""Fixture-only placement checks. No listeners, containers or credentials."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from realtime_peak import assignment, placement, route_streams


def route(rides, replicas, losses, skew=None):
    riders = []
    for index in range(rides*100):
        primary, fallback = assignment(index, replicas, skew, losses, rides*100)
        r = {'Port': primary, 'Ride': index // 100}
        if fallback is not None:
            r['Alternate'] = fallback
        riders.append(r)
    return riders


class RoutingTests(unittest.TestCase):
    def test_overlap_survives_host_loss_without_duplicate_uploaders(self):
        riders = [dict(Ride=i // 100) for i in range(1000)]
        extras = route_streams(riders, range(9), 5, None, 3)
        self.assertEqual((len(riders), len(extras)), (1000, 50))
        for extra in extras:
            self.assertEqual(extra['Ride'], riders[extra['Index']]['Ride'])
        streams = riders + extras
        self.assertEqual(placement(streams, range(9))[0], [117]*6 + [116]*3)
        self.assertEqual(sum('Alternate' in s for s in streams), 351)
        self.assertEqual(placement(streams, range(9), after=True)[0], [0]*3 + [175]*6)

    def test_skew_without_loss_never_reconnects(self):
        riders = [dict(Ride=0) for _ in range(100)]
        extras = route_streams(riders, range(6), 5, 24, 0)
        self.assertFalse(any('Alternate' in s for s in riders + extras))

    def test_peak_host_loss_balances_every_survivor(self):
        riders = route(10, 9, 3)
        self.assertEqual(placement(riders, range(9))[0], [112] + [111]*8)
        self.assertEqual(sum('Alternate' in r for r in riders), 334)
        counts, largest = placement(riders, range(9), after=True)
        self.assertEqual(counts, [0]*3 + [167]*4 + [166]*2)
        self.assertLessEqual(largest, 102)

    def test_legacy_skew(self):
        riders = route(10, 6, 1, 24)
        self.assertEqual(placement(riders, range(6))[0], [240] + [152]*5)
        self.assertEqual(placement(riders, range(6), after=True)[0], [0] + [200]*5)

    def test_fallback_never_returns_to_failed_host(self):
        for replicas in range(2, 13):
            for skew in (None, 24):
                for losses in range(1, 2 if skew else replicas):
                    for rides in (1, 3, 10):
                        riders = route(rides, replicas, losses, skew)
                        for r in riders:
                            self.assertEqual('Alternate' in r, r['Port'] < losses)
                        loads, _ = placement(riders, range(replicas), after=True)
                        self.assertEqual(sum(loads[:losses]), 0)
                        self.assertEqual(sum(loads), rides*100)
                        self.assertLessEqual(max(loads[losses:]) - min(loads[losses:]), 1)
