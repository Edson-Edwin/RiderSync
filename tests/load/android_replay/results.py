"""Validate the offline on-device fixture and print synthetic metrics only."""
import argparse
import json
import sys
from pathlib import Path


METRICS = ("run", "arm", "phase", "fixes", "invalid", "late", "cpu_ms", "wall_ms", "frames",
           "build_p95_us", "raster_p95_us", "motion_frames", "submission_p95_us", "pss_kib",
           "streams", "snapshots")


def measurements(rows):
    if len(rows) != 13 or rows[-1] != {"done": True, "smoke": False}:
        raise ValueError("Expected a completed six-arm run")
    order = ("before", "after", "after", "before", "before", "after")
    for i, row in enumerate(rows[:-1]):
        run = i // 2
        phase = "moving" if i % 2 else "stationary"
        if (row["run"], row["arm"], row["phase"]) != (run, order[run], phase):
            raise ValueError("Unexpected run order")
        if row["fixes"] != 3000 or not 29500 <= row["wall_ms"] <= 30500:
            raise ValueError("Workload or duration changed")
        samples = row["power"]
        if len(samples) != 32 or len(row["pss_kib"]) != 6:
            raise ValueError("Incomplete power or PSS observations")
        unplugged = all(s["plug"] == 0 for s in samples)
        charges = [s["charge"] for s in samples]
        charge = charges[0] - charges[-1] if unplugged and min(charges) > 0 else None
        if charge is not None and charge < 0:
            charge = None
        yield {k: row[k] for k in METRICS} | {
            "pair": run // 2 + 1, "unplugged": unplugged, "charge_delta_uah": charge,
            "charge_levels": len(set(charges)),
        }


def validated(rows, complete_pairs=False):
    data = list(measurements(rows))
    interrupted = {r["pair"] for r in data if r["streams"] != 1}
    if interrupted:
        if not complete_pairs:
            raise ValueError("A stream restarted. The complete run is invalid")
        print(f"Excluded interrupted pairs {sorted(interrupted)}", file=sys.stderr)
        data = [r for r in data if r["pair"] not in interrupted]
    if not data:
        raise ValueError("No complete pairs")
    if any(r["invalid"] or (r["phase"] == "moving" and r["motion_frames"] != 300) for r in data):
        raise ValueError("Missed or incorrect displayed marker updates")
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--complete-pairs", action="store_true",
                        help="exclude both arms if either was interrupted, report exclusions on stderr")
    args = parser.parse_args()
    rows = [json.loads(line) for line in args.file.read_text().splitlines()]
    try:
        for sample in validated(rows, args.complete_pairs):
            print(json.dumps(sample))
    except (KeyError, ValueError) as exc:
        parser.error(str(exc))
