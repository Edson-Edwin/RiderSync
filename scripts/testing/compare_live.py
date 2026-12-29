#!/usr/bin/env python3
"""Alternate isolated loopback tracking trials, preserving aggregate rows as they finish.

Use a fresh --output path. Print the comparison as JSON to stdout. The supervisor
creates disposable Docker fixtures. --report-only never starts a fixture.
Use --symmetric for current builds. Matching binaries then measure A/A noise:
a successful command validates the evidence and the optimization verdict is null.
For a release decision, capture identical-build trials first and supply that
JSONL via --noise-output. The uncalibrated comparison is a screening test.
"""
import argparse
import hashlib
import itertools
import json
import math
from pathlib import Path
import platform
import statistics
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
SUPERVISOR = ROOT / 'tests/load/realtime_peak.py'
ROUNDS = {False: (5, 20), True: (3, 1800)}
METRICS = ('realtime_cpu_cores', 'realtime_rss_mean_mib', 'realtime_rss_peak_mib',
           'sse_bytes_per_rider_minute', 'p95_ms_upper', 'p99_ms_upper')
TARGETS = {'realtime_cpu_cores': 1.50, 'realtime_rss_mean_mib': 140,
           'sse_bytes_per_rider_minute': 1_007_565}


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def schedule(pairs):
    for index in range(pairs):
        for arm in (('control', 'candidate') if index % 2 == 0 else ('candidate', 'control')):
            yield index + 1, arm


def command(binary, driver, arm, rounds, candidate_procs=2, go_gc=100, symmetric=False):
    cmd = [sys.executable, str(SUPERVISOR), '--driver', str(driver), '--binary', str(binary),
           '--rides', '10', '--replicas', '6', '--rounds', str(rounds), '--cap-replicas',
           '--window-ms', '12']
    if symmetric or go_gc != 100:
        cmd.extend(['--go-gc', str(go_gc)])
    if symmetric or arm == 'candidate':
        cmd.extend(['--batch', '--authority'])
        if symmetric or candidate_procs != 2:
            cmd.extend(['--procs', str(candidate_procs)])
    return cmd


def failures(row, hashes, rounds, candidate_procs=2, go_gc=100, symmetric=False):
    result = row.get('result', {})
    arm = row['arm']
    authority = symmetric or arm == 'candidate'
    expected = 1000 * rounds * 99
    required = {'binary_sha256': hashes[arm], 'rides': 10, 'replicas': 6, 'capped': True,
                'window_ms': 12, 'rounds': rounds, 'expected': expected, 'offered': 1000 * rounds,
                'streams': 1000, 'overlap_percent': 0,
                'streams_per_replica': [167, 167, 167, 167, 166, 166],
                'batch_requested': authority, 'authority_requested': authority,
                'missing': 0, 'missed_sends': 0, 'upload_errors': 0}
    issues = [name for name, value in required.items() if result.get(name) != value]
    # Only legacy rows predate the explicit runtime settings in the supervisor.
    if result.get('go_gc', None if symmetric else 100) != go_gc:
        issues.append('go_gc')
    if result.get('procs', None if symmetric else 2) != (candidate_procs if authority else 2):
        issues.append('procs')
    if row.get('driver_sha256') != hashes['driver']:
        issues.append('driver_sha256')
    if row.get('exit_code') != 0:
        issues.append('supervisor')
    if result.get('sharing_sessions', 0) != (1000 if authority else 0):
        issues.append('sharing_sessions')
    if result.get('fault_second') is not None:
        issues.append('unexpected_fault')
    counts = result.get('counts', {})
    for field in ('Received', 'Duplicate', 'Reordered', 'Foreign', 'Invalid', 'StreamFailures',
                  'LatestMissed'):
        if counts.get(field) != (expected if field == 'Received' else 0):
            issues.append('counts.' + field)
    for name in METRICS:
        val = result.get(name)
        if (type(val) not in (int, float) or not math.isfinite(val) or val <= 0
                or (name == 'p95_ms_upper' and val > 500)):
            issues.append(name)
    slow = counts.get('Over500ms')
    if type(slow) is not int or not 0 <= slow <= expected // 20:
        issues.append('counts.Over500ms')
    per_ride = result.get('ride_p95_ms_upper', [])
    if len(per_ride) != 10 or any(type(x) is not int or not 0 < x <= 500 for x in per_ride):
        issues.append('ride_p95_ms_upper')
    late = result.get('scheduled_over_50ms_late')
    if type(late) is not int or not 0 <= late <= 10 * rounds:
        issues.append('driver_lag')
    if authority and not (result.get('tuple_frames', 0) > 0 and result.get('tuple_fixes', 0) > 0):
        issues.append('no_tuple_evidence')
    return issues


def paired_stats(pairs):
    left, right = zip(*pairs)
    before, after = statistics.median(left), statistics.median(right)
    changes = [b - a for a, b in pairs]
    # Enumerate all resamples of the independent pairs, never individual fixes.
    boot = sorted(statistics.median(xs) for xs in itertools.product(changes, repeat=len(changes)))
    margin = len(boot) // 40
    return {'control': before, 'candidate': after, 'control_range': [min(left), max(left)],
            'candidate_range': [min(right), max(right)],
            'median_change_pct': round(100 * (after - before) / before, 3),
            'paired_deltas': [round(d, 6) for d in changes],
            'paired_median_delta': round(statistics.median(changes), 6),
            'paired_median_bootstrap_95': [round(boot[margin], 6), round(boot[-margin-1], 6)]}


def compare(rows, hashes, soak=False, candidate_procs=2, go_gc=100, symmetric=False):
    pairs, rounds = ROUNDS[soak]
    order = list(schedule(pairs))
    seen, issues = {}, []
    for index, row in enumerate(rows):
        key = row.get('pair'), row.get('arm')
        if index >= len(order) or key != order[index]:
            issues.append({'row': index + 1, 'failures': ['unexpected_pair_or_order']})
        if key not in order or key in seen:
            continue
        failed = failures(row, hashes, rounds, candidate_procs, go_gc, symmetric)
        if failed:
            issues.append({'pair': key[0], 'arm': key[1], 'failures': failed})
        seen[key] = row.get('result', {})
    missing = [{'pair': p, 'arm': a} for p, a in order if (p, a) not in seen]
    complete = [p for p in range(1, pairs + 1)
                if (p, 'control') in seen and (p, 'candidate') in seen]
    metrics = {}
    for field in METRICS:
        data = [(seen[p, 'control'].get(field), seen[p, 'candidate'].get(field)) for p in complete]
        if data and all(type(x) in (int, float) and math.isfinite(x) and x > 0
                        for pair in data for x in pair):
            metrics[field] = paired_stats(data)
    regressions = [k for k, v in metrics.items() if v['candidate'] > v['control']]
    target_misses = [k for k, t in TARGETS.items() if k in metrics and metrics[k]['candidate'] > t]
    evidence = not issues and not missing
    noise_only = symmetric and hashes['control'] == hashes['candidate']
    return {'comparison': 'A/A' if noise_only else ('symmetric' if symmetric else 'legacy'),
            'go_gc': go_gc, 'control_procs': candidate_procs if symmetric else 2,
            'candidate_procs': candidate_procs, 'rounds': rounds, 'planned_pairs': pairs, 'paired_rows': len(complete),
            'sha256': hashes, 'missing_trials': missing, 'issues': issues, 'metrics': metrics,
            'higher_candidate_medians': regressions, 'stretch_targets': TARGETS,
            'missed_stretch_targets': target_misses,
            'evidence_valid': evidence, 'passed': None if noise_only else evidence and not regressions}


def qualify(report, noise):
    """Check independent control variation before claiming a resource saving."""
    if report['comparison'] != 'symmetric' or noise['comparison'] != 'A/A':
        raise ValueError('expected a symmetric comparison and identical-build calibration')
    if (not noise['evidence_valid'] or
            any(report[k] != noise[k] for k in ('go_gc', 'control_procs', 'rounds')) or
            any(report['sha256'][k] != noise['sha256'][k] for k in ('control', 'driver'))):
        raise ValueError('control calibration is invalid or mismatched')
    wins = 4 if report['planned_pairs'] == 5 else 3
    bounds, gains = {}, []
    for key, values in noise['metrics'].items():
        bound = max(abs(delta) for delta in values['paired_deltas'])
        bounds[key] = bound
        if key not in TARGETS or key not in report['metrics']:
            continue
        trial = report['metrics'][key]
        if (-trial['paired_median_delta'] > bound and
                sum(d < 0 for d in trial['paired_deltas']) >= wins):
            gains.append(key)
    report.update(control_variation=bounds, repeatable_savings=gains,
                  qualified=bool(report['passed'] and gains))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('control', 'candidate', 'driver', 'output'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--go-gc', type=int, choices=(60, 100), default=100)
    parser.add_argument('--candidate-procs', type=int, choices=(1, 2), default=2)
    parser.add_argument('--symmetric', action='store_true',
                        help='apply --candidate-procs, authority and batching to both builds')
    parser.add_argument('--soak', action='store_true', help='three pairs of 1,800 rounds')
    parser.add_argument('--report-only', action='store_true', help='recheck rows against these binaries')
    parser.add_argument('--noise-output', type=Path, help='frozen A/A JSONL with the same control and driver')
    args = parser.parse_args()
    pairs, rounds = ROUNDS[args.soak]
    try:
        paths = {k: getattr(args, k).resolve(strict=True) for k in ('control', 'candidate', 'driver')}
        hashes = {k: digest(path) for k, path in paths.items()}
        if args.noise_output:
            if not args.symmetric or hashes['control'] == hashes['candidate']:
                parser.error('calibration applies only to distinct builds with --symmetric')
            calibration = [json.loads(line) for line in args.noise_output.read_text().splitlines()]
            noise = compare(calibration, dict(hashes, candidate=hashes['control']),
                            args.soak, args.candidate_procs, args.go_gc, True)
            if not noise['evidence_valid']:
                parser.error('invalid or mismatched control calibration')
        if args.report_only:
            rows = [json.loads(line) for line in args.output.read_text().splitlines()]
        else:
            rows = []
            with args.output.open('x') as out:
                for pair, arm in schedule(pairs):
                    print(f'Pair {pair}/{pairs}, {arm}, {rounds} rounds', file=sys.stderr, flush=True)
                    if digest(paths['driver']) != hashes['driver'] or digest(paths[arm]) != hashes[arm]:
                        raise ValueError('executable changed between trials')
                    proc = subprocess.run(command(paths[arm], paths['driver'], arm, rounds,
                                                  args.candidate_procs, args.go_gc, args.symmetric),
                                          stdout=subprocess.PIPE, text=True, cwd=ROOT)
                    result = json.loads(proc.stdout) if proc.stdout.strip() else {}
                    row = dict(pair=pair, arm=arm, driver_sha256=hashes['driver'], exit_code=proc.returncode,
                               host=platform.system() + ' ' + platform.machine(), result=result)
                    print(json.dumps(row), file=out, flush=True)
                    rows.append(row)
                    if not result or result.get('binary_sha256') != hashes[arm]:
                        break
        report = compare(rows, hashes, args.soak, args.candidate_procs, args.go_gc, args.symmetric)
        if args.noise_output:
            qualify(report, noise)
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        parser.error(str(exc))
    print(json.dumps(report, allow_nan=False))
    return 0 if report['evidence_valid'] and report.get('qualified', report['passed']) is not False else 1


if __name__ == '__main__':
    raise SystemExit(main())
