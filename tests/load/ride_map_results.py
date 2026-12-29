"""Freeze the map pilot threshold or evaluate two interleaved benchmark batches."""
import argparse
import json
import math
import os
import random
import statistics
import subprocess
from pathlib import Path


def load(path):
    env = json.loads((path / "environment.json").read_text())
    rows = [json.loads(line) for line in (path / "sessions.jsonl").read_text().splitlines()]
    if env["phase"] not in {"calibrate", "compare"} or not isinstance(env["samples"], int) or env["samples"] < 1:
        raise ValueError("Invalid benchmark phase or sample count")
    modes = ["baseline"] if env["phase"] == "calibrate" else ["baseline", "rest", "graphql"]
    expected = {(b, m, i) for b in (1, 2) for m in modes for i in range(env["samples"])}
    if {(r["batch"], r["mode"], r["index"]) for r in rows} != expected or len(rows) != len(expected):
        raise ValueError("Incomplete or duplicate benchmark sessions")
    for row in rows:
        for k in ("bytes", "requests", "sql", "profileBatches", "errors", "browserErrors", "waypointMs", "rosterMs"):
            if k in ("waypointMs", "rosterMs") and row[k] is None:
                continue
            if not math.isfinite(row[k]) or row[k] < 0:
                raise ValueError("Invalid session measurement")
        if row["bytes"] == 0 or row["requests"] == 0:
            raise ValueError("Missing network measurements")
        if env.get("conditionalGraphQL"):
            checked = row.get("unchangedReads")
            if (not isinstance(checked, int) or checked < 0 or
                    checked > max(0, row["rosterReads"] - 1) or (checked and row["mode"] != "graphql")):
                raise ValueError("Invalid unchanged map checks")
    return env, rows


def p95(values):
    return sorted(values)[math.ceil(len(values) * .95) - 1]


def measure(rows):
    ready = [r for r in rows if r["waypointMs"] is not None and r["rosterMs"] is not None]
    return dict(opens=len(rows), failed=len(rows) - len(ready),
                errors=sum(r["errors"] + r["browserErrors"] for r in rows),
                waypoint_p50_ms=statistics.median(r["waypointMs"] for r in ready) if ready else None,
                waypoint_p95_ms=p95([r["waypointMs"] for r in ready]) if ready else None,
                roster_p50_ms=statistics.median(r["rosterMs"] for r in ready) if ready else None,
                roster_p95_ms=p95([r["rosterMs"] for r in ready]) if ready else None,
                roster_gap_p95_ms=p95([r["maxRosterGapMs"] for r in rows]) if all("maxRosterGapMs" in r for r in rows) else None,
                min_roster_reads=min(r["rosterReads"] for r in rows) if all("rosterReads" in r for r in rows) else None,
                min_unchanged_reads=min(r.get("unchangedReads", 0) for r in rows),
                **{key: statistics.mean(r[key] for r in rows) for key in ("bytes", "requests", "sql", "profileBatches")})


def freeze(path, floor):
    env, rows = load(path)
    if env["phase"] != "calibrate" or not math.isfinite(floor) or floor <= 0:
        raise ValueError("Expected a calibration dataset and positive minimum saving")
    if measure(rows)["failed"] or measure(rows)["errors"]:
        raise ValueError("Resolve baseline failures before freezing a target")
    baseline = p95([r["waypointMs"] for r in rows])
    a, b = (p95([r["waypointMs"] for r in rows if r["batch"] == k]) for k in (1, 2))
    saving = max(floor, .2 * baseline, 2 * abs(a - b))
    return dict(environment=env, run_p95_ms=[a, b], baseline_p95_ms=baseline,
                minimum_saving_ms=saving, target_p95_ms=baseline - saving, floor_ms=floor)


def interval(control, candidate):
    """Resample matched browser opens. Two planned looks use 97.5% intervals each."""
    rand = random.Random(8241)
    n = len(control)
    improvements = []
    for _ in range(2000):
        indexes = rand.choices(range(n), k=n)
        improvements.append(p95([control[i] for i in indexes]) - p95([candidate[i] for i in indexes]))
    improvements.sort()
    return [improvements[24], improvements[1975]]


def compare(target, directory, extra=None):
    env, rows = load(directory)
    calibration = target["environment"]
    match = ("revision", "sourceSha256", "windowMs", "riders", "profileDelayMs", "browser", "cpu",
             "node", "jdk", "network", "concurrency", "cache", "server")
    if (env["phase"] != "compare" or env.get("conditionalGraphQL") != calibration.get("conditionalGraphQL")
            or any(env[k] != calibration[k] for k in match)):
        raise ValueError("Comparison and calibration must have matching workload, builds and environment")
    if extra:
        second, extension = load(extra)
        if not env.get("runId") or not second.get("runId") or env["runId"] == second["runId"] or rows == extension:
            raise ValueError("The extension must contain independently collected sessions")
        if (env.get("conditionalGraphQL") != second.get("conditionalGraphQL")
                or any(env[k] != second[k] for k in (*match, "samples", "phase"))):
            raise ValueError("The one allowed extension must repeat the same workload and sample count")
        rows.extend({**r, "index": env["samples"] + r["index"]} for r in extension)
    full = (calibration["samples"] >= 100 and env["samples"] >= 100 and env["windowMs"] == 60000
            and env["riders"] == 10 and env["profileDelayMs"] == 0 and isinstance(env["network"], dict))
    report = {"scope": "primary local workload" if full else "diagnostic only", "runs": []}
    for batch in (1, 2):
        arms = {m: sorted((r for r in rows if r["mode"] == m and r["batch"] == batch),
                          key=lambda r: r["index"]) for m in ("baseline", "rest", "graphql")}
        baseline = measure(arms["baseline"])
        for mode, sessions in arms.items():
            metrics = measure(sessions)
            result = dict(batch=batch, mode=mode, **metrics)
            if mode != "baseline" and (baseline["failed"] or metrics["failed"]):
                result["assessment"] = "control timed out; rerun" if baseline["failed"] else "guardrail failed"
            if mode != "baseline" and baseline["failed"] == metrics["failed"] == 0:
                ci = interval([r["waypointMs"] for r in arms["baseline"]], [r["waypointMs"] for r in sessions])
                result["p95_saving_interval_ms"] = ci
                result["byte_saving_pct"] = 100 * (1 - metrics["bytes"] / baseline["bytes"])
                saving = target["minimum_saving_ms"]
                benefit = metrics["waypoint_p95_ms"] <= target["target_p95_ms"] and ci[0] >= saving
                byte_pass = result["byte_saving_pct"] >= 30
                # Fewer completed refreshes on a saturated machine can look like a bandwidth saving.
                fresh = (metrics["min_roster_reads"] is not None and metrics["min_roster_reads"] >= 11 and
                         metrics["roster_gap_p95_ms"] <= 6000)
                control_fresh = (baseline["min_roster_reads"] is not None and baseline["min_roster_reads"] >= 11
                                 and baseline["roster_gap_p95_ms"] <= 6000)
                safe = (fresh and metrics["errors"] <= baseline["errors"] and
                        all(metrics[k] <= 1.05 * baseline[k] for k in ("waypoint_p95_ms", "roster_p95_ms")))
                if full and mode == "graphql" and env.get("conditionalGraphQL"):
                    safe = safe and metrics["min_unchanged_reads"] > 0
                # A change in control speed can change the absolute target verdict.
                recalibrated_pass = baseline["waypoint_p95_ms"] - metrics["waypoint_p95_ms"] >= saving
                frozen_pass = metrics["waypoint_p95_ms"] <= target["target_p95_ms"]
                if not control_fresh:
                    outcome = "control missed its refresh cadence; rerun"
                elif not safe:
                    outcome = "guardrail failed"
                elif not byte_pass and recalibrated_pass != frozen_pass:
                    outcome = "control drift changes verdict; recalibrate"
                elif byte_pass or benefit:
                    outcome = "local performance threshold met"
                elif ci[0] <= saving <= ci[1]:
                    outcome = "inconclusive at sample limit" if extra else "repeat one matched batch pair"
                else:
                    outcome = "benefit below threshold"
                result["assessment"] = outcome if full else "insufficient primary samples"
            report["runs"].append(result)
    service_path, removal_path = directory / "service-work.json", directory / "revocation.json"
    bounded = {}
    if service_path.is_file():
        counts = json.loads(service_path.read_text())
        checks = env.get("conditionalGraphQL")
        for mode, operation in (("rest", "mapRest"), ("graphql", "mapGraphQL")):
            bounded[mode] = all(
                counts[str(n)][op][k] == counts["2"][operation][k]
                for n in ((2, 10, 50, 100) if checks else (2, 10, 50))
                for op in ((operation, "mapInitial", "mapChecked") if checks and mode == "graphql" else (operation,))
                for k in ("sql", "profileBatches"))
    removals = json.loads(removal_path.read_text()) if removal_path.is_file() else []
    blocked_ms = {r["mode"]: r["removalToBlockedMs"] for r in removals}
    report["bounded_backend_work"] = bounded
    report["private_map_removal_ms"] = blocked_ms
    report["eligible_for_staging"] = [mode for mode in ("rest", "graphql")
        if full and bounded.get(mode) and mode in blocked_ms and "baseline" in blocked_ms and
        blocked_ms[mode] <= blocked_ms["baseline"] + 1000 and all(
        r.get("assessment") == "local performance threshold met" for r in report["runs"] if r["mode"] == mode)]
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="collect both baselines, freeze the target, then interleave three arms")
    run.add_argument("directory", type=Path)
    run.add_argument("--floor-ms", type=float, default=150.)
    lock = commands.add_parser("freeze")
    lock.add_argument("calibration", type=Path)
    lock.add_argument("target", type=Path)
    lock.add_argument("--floor-ms", type=float, default=150.)
    assess = commands.add_parser("compare")
    assess.add_argument("target", type=Path)
    assess.add_argument("comparison", type=Path)
    assess.add_argument("--extra", type=Path)
    args = parser.parse_args()
    if args.command == "run":
        output = args.directory.resolve()
        output.mkdir(parents=True, exist_ok=False)
        service = Path(__file__).resolve().parents[2] / "services/ride-service"
        target = output / "target.json"
        for phase in ("calibrate", "compare"):
            folder = output / phase
            env = {**os.environ, "MAP_PILOT_BENCHMARK": "1", "MAP_PILOT_PHASE": phase,
                   "MAP_PILOT_OUTPUT": str(folder), "MAP_PILOT_TARGET": str(target)}
            subprocess.run(["mvn", "-B", "-ntp", "-Dtest=RideMapBenchmarkTest", "test"], env=env,
                           cwd=service, check=True)
            if phase == "calibrate":
                record = freeze(folder, args.floor_ms)
                target.write_text(json.dumps(record, indent=2))
                print(f"Frozen target: {record['target_p95_ms']:.1f} ms", flush=True)
        report = compare(record, output / "compare")
        (output / "result.json").write_text(json.dumps(report, indent=2))
        print(f"{report['scope']}. Report saved in {output / 'result.json'}")
    elif args.command == "freeze":
        record = freeze(args.calibration, args.floor_ms)
        with args.target.open("x") as output:
            json.dump(record, output, indent=2)
        print(f"Frozen waypoint p95 target: {record['target_p95_ms']:.1f} ms")
    else:
        print(json.dumps(compare(json.loads(args.target.read_text()), args.comparison, args.extra), indent=2))


if __name__ == "__main__":
    main()
