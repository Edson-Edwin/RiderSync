"""Aggregate consecutive, alternating Java/Go pairs with pinned binaries."""
import argparse
import json
from pathlib import Path
from statistics import median

MIGRATED = ("auth-service", "ride-service", "rental-service")


def metrics(row):
    live = row["live"]
    mixed = row["mixed"]
    result = {}
    for name in MIGRATED:
        result[name+" MiB"] = mixed["services"][name]["mean_mib"]
    result["Migrated services MiB"] = sum(result.values())
    for phase in ("idle", "reads", "live", "mixed"):
        result[phase+" MiB"] = row[phase]["mean_mib"]
        result[phase+" cores"] = row[phase]["mean_cores"]
    result["Ride list p95 ms"] = row["reads"]["p95_ms"]
    result["Peer p95 ms"] = live["peer_p95_ms"]
    result["Peer p99 ms"] = live["peer_p99_ms"]
    result["Journey p95 ms"] = mixed["journey_p95_ms"]
    result["Journey p99 ms"] = mixed["journey_p99_ms"]
    result["Startup seconds"] = row["start_seconds"]
    if "extended" in row:
        extra = row["extended"]
        result["Warm live MiB"] = extra["mean_mib"]
        result["Warm live cores"] = extra["mean_cores"]
        result["Warm peer p95 ms"] = extra["peer_p95_ms"]
        result["Warm peer p99 ms"] = extra["peer_p99_ms"]
    return result


def compare(rows):
    if not rows or len(rows) % 2:
        raise ValueError("Expected complete pairs")
    arms = {"java": [], "go": []}
    seen = {}
    for i, row in enumerate(rows):
        arm = row["arm"]
        if arm != ("java", "go", "go", "java")[i % 4]:
            raise ValueError("Expected alternating Java/Go then Go/Java pairs")
        for group in ("images", "mounted_sha256"):
            for name, digest in row[group].items():
                key = (group, name, arm if name in MIGRATED else "common")
                if seen.setdefault(key, digest) != digest:
                    raise ValueError(f"{name} changed between trials")
        workload = (row["revision"], row["reads"]["checked"], row["idle"]["samples"],
                    row["live"]["uploads"], row["mixed"]["requests"])
        if seen.setdefault("workload", workload) != workload:
            raise ValueError("Revision or workload changed")
        if (len(row["images"]) != 17 or row["live"]["uploads"]*4 != row["live"]["deliveries"]
                or not row["live"]["chat_denied_after_removal"] or not row["contracts"]["revoked_denied"]):
            raise ValueError("Incomplete workload")
        if "extended" in row:
            uploads = row["extended"]["uploads"]
            if (seen.setdefault("extended", uploads) != uploads or uploads*4 != row["extended"]["deliveries"]):
                raise ValueError("Incomplete extended workload")
        if i % 2 and ("extended" in row) != ("extended" in rows[i-1]):
            raise ValueError("Both arms must have the same measurement windows")
        arms[arm].append(metrics(row))
    for key in dict.fromkeys(key for row in arms["java"] for key in row):
        a, b = ([r[key] for r in arm if key in r] for arm in arms.values())
        before, after = median(a), median(b)
        change = f"{(after/before-1)*100:+.1f}%" if before else "n/a"
        lower = sum(y < x for x, y in zip(a, b))
        yield (key, round(before, 5), round(after, 5), change, f"{lower}/{len(a)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reports", type=Path, nargs="+")
    rows = [json.loads(line) for path in parser.parse_args().reports for line in path.read_text().splitlines()]
    print("Metric | Java median | Go median | Change | Pairs lower")
    for result in compare(rows):
        print(" | ".join(map(str, result)))
