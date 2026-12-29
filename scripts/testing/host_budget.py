#!/usr/bin/env python3
"""Read-only Linux host sampler. Emit aggregate JSON Lines without names or process data.

Run on the trial server during realistic traffic, backups and an isolated restore.
Select the filesystem holding Docker data. No Docker or provider credentials needed.
"""
import argparse
from collections import deque
import json
import math
from pathlib import Path
import time


def sample(disk, proc=Path("/proc")):
    with (proc / "stat").open() as f:
        # Guest time is already accounted for in user/nice. Report iowait
        # and steal separately rather than attributing them to applications.
        cpu = list(map(int, f.readline().split()[1:9]))
    memory = {line.split()[0]: int(line.split()[1])
              for line in (proc / "meminfo").read_text().splitlines()}
    swap = {k: int(v) for k, v in map(str.split, (proc / "vmstat").read_text().splitlines())
            if k in {"pswpin", "pswpout"}}
    return {"cpu": cpu, "swap": swap, "memory_kib": memory["MemTotal:"],
            "available_kib": memory["MemAvailable:"], "disk": disk}


def interval(start, end):
    delta = [b - a for a, b in zip(start["cpu"], end["cpu"])]
    ticks = sum(delta)
    if len(delta) != 8 or ticks <= 0 or any(n < 0 for i, n in enumerate(delta) if i != 4):
        raise ValueError("invalid CPU counters")
    swap = {k: end["swap"][k] - start["swap"][k] for k in ("pswpin", "pswpout")}
    if min(swap.values()) < 0:
        raise ValueError("swap counters reset")
    disk = end["disk"]
    return {
        "cpu_busy_pct": round(100 * sum(delta[i] for i in (0, 1, 2, 5, 6)) / ticks, 3),
        "iowait_pct": round(100 * max(0, delta[4]) / ticks, 3),
        "steal_pct": round(100 * delta[7] / ticks, 3),
        "available_mib": round(end["available_kib"] / 1024, 2),
        "available_pct": round(100 * end["available_kib"] / end["memory_kib"], 2),
        "free_disk_mib": round(disk.free / 2**20, 2),
        "free_disk_pct": round(100 * disk.free / disk.total, 2),
        "disk_growth_mib": round((disk.used - start["disk"].used) / 2**20, 2),
        "swap_in_pages": swap["pswpin"], "swap_out_pages": swap["pswpout"],
    }


def summarize(rows):
    """Screen a complete day. Five minutes of busy CPU counts as sustained load."""
    cpu = deque()
    elapsed = weighted = peak = growth = 0
    available = disk = 100
    swap = 0
    for row in rows:
        end = row["elapsed_s"]
        busy = row["cpu_busy_pct"]
        if not 0 < end - elapsed <= 65:
            raise ValueError("need continuous samples at least once per minute")
        if not all(0 <= x <= 100 for x in (busy, row["available_pct"], row["free_disk_pct"])):
            raise ValueError("invalid host percentage")
        if not math.isfinite(row["disk_growth_mib"]):
            raise ValueError("invalid disk measurement")
        available = min(available, row["available_pct"])
        disk = min(disk, row["free_disk_pct"])
        growth += row["disk_growth_mib"]
        for key in ("swap_in_pages", "swap_out_pages"):
            if type(row[key]) is not int or row[key] < 0:
                raise ValueError("invalid swap count")
            swap += row[key]
        cpu.append((elapsed, end, busy))
        weighted += busy * (end - elapsed)
        elapsed = end
        cutoff = end - 300
        while cpu[0][1] <= cutoff:
            start, stop, rate = cpu.popleft()
            weighted -= rate * (stop - start)
        if cutoff >= 0:
            peak = max(peak, (weighted - (cutoff - cpu[0][0]) * cpu[0][2]) / 300)
    concerns = []
    if elapsed < 86400:
        concerns.append("incomplete_day")
    if available < 25:
        concerns.append("memory_headroom")
    if disk < 25:
        concerns.append("disk_headroom")
    if peak >= 70:
        concerns.append("sustained_cpu")
    if swap:
        concerns.append("swap_activity")
    return dict(seconds=elapsed, min_available_pct=available, min_free_disk_pct=disk,
                disk_growth_mib=round(growth, 2), swap_pages=swap,
                max_five_minute_cpu_pct=round(peak, 2) if elapsed >= 300 else None,
                concerns=concerns)


def main():
    import shutil
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--filesystem", type=Path)
    mode.add_argument("--report", type=Path, help="screen a saved JSONL series collected at 60 s or faster")
    parser.add_argument("--seconds", type=int, default=86400)
    parser.add_argument("--interval", type=int, default=60)
    args = parser.parse_args()
    if args.report:
        try:
            with args.report.open() as source:
                result = summarize(json.loads(line) for line in source)
        except (OSError, KeyError, TypeError, ValueError) as error:
            parser.error(str(error))
        print(json.dumps(result))
        return int(bool(result["concerns"]))
    if not 1 <= args.interval <= args.seconds:
        parser.error("expected 1 <= interval <= seconds")
    previous = sample(shutil.disk_usage(args.filesystem))
    start = time.monotonic()
    elapsed = 0
    while elapsed < args.seconds:
        elapsed = min(elapsed + args.interval, args.seconds)
        time.sleep(max(0, start + elapsed - time.monotonic()))
        current = sample(shutil.disk_usage(args.filesystem))
        print(json.dumps({"unix_s": int(time.time()), "elapsed_s": round(time.monotonic() - start, 3),
                          **interval(previous, current)}), flush=True)
        previous = current


if __name__ == "__main__":
    raise SystemExit(main())
