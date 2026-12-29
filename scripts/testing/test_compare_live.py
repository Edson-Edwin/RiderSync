"""No Docker, sockets or provider access required."""
import copy
import unittest

from scripts.testing.compare_live import ROUNDS, command, compare, qualify, schedule

HASHES = {'control': 'first', 'candidate': 'second', 'driver': 'fixed'}


def rows(soak=False):
    pairs, rounds = ROUNDS[soak]
    result = []
    for pair, arm in schedule(pairs):
        new = arm == 'candidate'
        peak = dict(binary_sha256=HASHES[arm], rides=10, replicas=6, capped=True,
                    streams=1000, overlap_percent=0, sharing_sessions=1000 if new else 0,
                    window_ms=12, rounds=rounds, expected=rounds*99000, offered=rounds*1000,
                    streams_per_replica=[167]*4+[166]*2, batch_requested=new,
                    authority_requested=new, missing=0, missed_sends=0, upload_errors=0,
                    counts=dict(Received=rounds*99000, Duplicate=0, Reordered=0, Foreign=0,
                                Invalid=0, StreamFailures=0, LatestMissed=0, Over500ms=0),
                    realtime_cpu_cores=1.4 if new else 1.7, realtime_rss_mean_mib=130,
                    realtime_rss_peak_mib=155, sse_bytes_per_rider_minute=900000,
                    p95_ms_upper=52, p99_ms_upper=58, ride_p95_ms_upper=[52]*10,
                    scheduled_over_50ms_late=0, tuple_frames=10, tuple_fixes=20)
        result.append(dict(pair=pair, arm=arm, result=peak, driver_sha256=HASHES['driver'], exit_code=0))
    return result


class CompareTests(unittest.TestCase):
    def test_qualification_needs_repeated_gains_larger_than_control_noise(self):
        for soak in (False, True):
            data = rows(soak)
            for row in data:
                row['result'].update(procs=1, go_gc=60, batch_requested=True,
                                     authority_requested=True, sharing_sessions=1000)
            control = copy.deepcopy(data)
            for row in control:
                row['result'].update(binary_sha256=HASHES['control'],
                                     realtime_cpu_cores=1.7 if row['arm'] == 'control' else 1.6)
            noise = compare(control, dict(HASHES, candidate=HASHES['control']), soak, 1, 60, True)

            def verdict():
                report = compare(data, HASHES, soak, 1, 60, True)
                qualify(report, noise)
                return report['qualified']

            self.assertTrue(verdict())
            candidates = [r['result'] for r in data if r['arm'] == 'candidate']
            candidates[0]['realtime_cpu_cores'] = 1.7
            self.assertEqual(verdict(), not soak)
            candidates[1]['realtime_cpu_cores'] = 1.7
            self.assertFalse(verdict())
            for trial in candidates:
                trial['realtime_cpu_cores'] = 1.61
            self.assertFalse(verdict())
            with self.assertRaises(ValueError):
                qualify(compare(data, HASHES, soak, 1, 60, True), {**noise, 'go_gc': 100})

    def test_symmetric_commands_match_and_observed_settings_are_required(self):
        for procs, gc in ((1, 60), (2, 100)):
            control, candidate = [command('server', 'driver', arm, 20, procs, gc, symmetric=True)
                                  for arm in ('control', 'candidate')]
            self.assertEqual(control, candidate)
            for flag in ('--batch', '--authority'):
                self.assertIn(flag, control)
            for flag, value in (('--window-ms', 12), ('--procs', procs), ('--go-gc', gc)):
                self.assertEqual(control[control.index(flag) + 1], str(value))
            data = rows()
            for row in data:
                row['result'].update(procs=procs, go_gc=gc, batch_requested=True,
                                     authority_requested=True, sharing_sessions=1000)
            def check(trials):
                return compare(trials, HASHES, candidate_procs=procs, go_gc=gc, symmetric=True)
            self.assertTrue(check(data)['passed'])
            self.assertFalse(compare(data, HASHES)['evidence_valid'])
            for arm in (0, 1):
                for field in ('go_gc', 'procs', 'batch_requested', 'authority_requested',
                              'window_ms', 'sharing_sessions', 'tuple_fixes'):
                    with self.subTest(arm=arm, field=field):
                        bad = copy.deepcopy(data)
                        del bad[arm]['result'][field]
                        self.assertFalse(check(bad)['evidence_valid'])

    def test_same_binary_with_matched_settings_only_measures_noise(self):
        hashes = dict(HASHES, candidate=HASHES['control'])
        data = rows()
        for row in data:
            row['result'].update(binary_sha256=hashes['control'], procs=1, go_gc=60,
                                 batch_requested=True, authority_requested=True, sharing_sessions=1000)
        report = compare(data, hashes, candidate_procs=1, go_gc=60, symmetric=True)
        self.assertTrue(report['evidence_valid'])
        self.assertEqual(report['comparison'], 'A/A')
        self.assertIsNone(report['passed'])
        self.assertIn('realtime_cpu_cores', report['metrics'])

    def test_short_and_soak_controls(self):
        self.assertEqual(list(schedule(2)), [(1,'control'), (1,'candidate'), (2,'candidate'), (2,'control')])
        for soak in (False, True):
            trial = rows(soak)
            self.assertEqual(len(trial), 6 if soak else 10)
            report = compare(trial, HASHES, soak)
            self.assertTrue(report['passed'])
            self.assertEqual(report['metrics']['realtime_cpu_cores']['paired_median_bootstrap_95'],
                             [-0.3, -0.3])
            cmd = command('server', 'driver', 'control', report['rounds'])
            self.assertEqual(command('server','driver','candidate',report['rounds']),
                             cmd+['--batch','--authority'])
            self.assertIn('1800' if soak else '20', cmd)

    def test_hosted_gc_requires_both_arms(self):
        data = rows()
        self.assertFalse(compare(data, HASHES, go_gc=60)['passed'])
        for row in data:
            row['result']['go_gc'] = 60
        self.assertTrue(compare(data, HASHES, go_gc=60)['passed'])
        for arm in ('control', 'candidate'):
            self.assertIn('--go-gc', command('a','b',arm,20,1,60))

    def test_procs_is_checked_for_each_arm(self):
        data = rows()
        for row in data:
            row['result']['procs'] = 1 if row['arm'] == 'candidate' else 2
        self.assertFalse(compare(data, HASHES)['passed'])
        self.assertTrue(compare(data, HASHES, candidate_procs=1)['passed'])
        self.assertEqual(command('a','b','candidate',20,1)[-2:], ['--procs', '1'])

    def test_missing_reordered_duplicate_and_wrong_digest(self):
        data = rows()
        for bad in (data[:-1], data[1:], data[::-1], data + [data[-1]]):
            self.assertFalse(compare(bad, HASHES)['evidence_valid'])
        self.assertEqual(compare(data[:-1], HASHES)['missing_trials'], [{'pair':5, 'arm':'candidate'}])
        for exe in HASHES:
            self.assertFalse(compare(data, {**HASHES, exe:'rebuilt'})['passed'])

    def test_quality_failure_never_hidden_by_median(self):
        data = rows()
        for field, value in (('missing',1), ('tuple_frames',0), ('rounds',1800), ('window_ms',0), ('go_gc',60),
                             ('sharing_sessions', 999), ('p95_ms_upper', 501), ('streams', 1050),
                             ('scheduled_over_50ms_late',201), ('authority_requested',False),
                             ('ride_p95_ms_upper',[40]*9+[501]), ('p99_ms_upper',None)):
            with self.subTest(field=field):
                bad = copy.deepcopy(data)
                bad[1]['result'][field] = value
                self.assertIn(field if field not in ('tuple_frames','scheduled_over_50ms_late')
                              else ('no_tuple_evidence' if field=='tuple_frames' else 'driver_lag'),
                              compare(bad, HASHES)['issues'][0]['failures'])
        data[0]['result']['counts']['Received'] -= 1
        data[2]['exit_code'] = 1
        self.assertEqual(len(compare(data, HASHES)['issues']), 2)

    def test_report_regressions_even_when_absolute_gate_passes(self):
        data = rows()
        for row in data:
            if row['arm'] == 'candidate':
                row['result'].update(realtime_rss_mean_mib=152, p95_ms_upper=54)
        result = compare(data,HASHES)
        self.assertTrue(result['evidence_valid'])
        self.assertFalse(result['passed'])
        self.assertEqual(result['higher_candidate_medians'], ['realtime_rss_mean_mib','p95_ms_upper'])
        self.assertEqual(result['missed_stretch_targets'], ['realtime_rss_mean_mib'])
