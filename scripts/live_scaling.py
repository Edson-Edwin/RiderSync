#!/usr/bin/env python3
"""Compute dry-run recommendations from one sample or a stream of fleet telemetry."""
import argparse
import json
import sys
import time
from dataclasses import dataclass

# Hybrid production settings. Round down per replica before aggregating.
SLOTS = 256 * 80 // 100
RIDE_SLOTS = 128 * 80 // 100
MIN_REPLICAS = 2


@dataclass(frozen=True)
class Policy:
    startup_s: int = 120
    horizon_s: int = 300
    late_grace_s: int = 900
    cooldown_s: int = 600
    max_age_s: int = 30
    overlap_pct: int = 0


def count(value, field):
    if type(value) is not int or value < 0:
        raise ValueError(f"{field} must be a non-negative integer")
    return value


def ceil_div(n, divisor):
    return (n + divisor - 1) // divisor


def placement(sample, totals):
    """Ordered failure domains. An explicit domain list must cover the fleet."""
    if "domains" not in sample:
        return ()
    domains = sample["domains"]
    if not isinstance(domains, list) or not domains:
        raise ValueError("domains must be a non-empty list")
    rows = []
    for domain in domains:
        if not isinstance(domain, dict):
            raise ValueError("expected a failure domain")
        active, ready, empty = (count(domain.get(k), k) for k in ("active", "ready", "empty_ready"))
        if not empty <= ready <= active:
            raise ValueError("invalid domain readiness")
        rows.append((active, ready, empty))
    if tuple(map(sum, zip(*rows))) != totals:
        raise ValueError("domain counts must match fleet totals")
    return tuple(rows)


def plan(sample, now, policy=Policy()):
    """Return an aggregate recommendation. Never emit ride keys or call a provider."""
    if not isinstance(sample, dict):
        raise ValueError("expected one aggregate sample")
    count(now, "now")
    for field, value in vars(policy).items():
        count(value, field)
    if not policy.startup_s or not policy.cooldown_s:
        raise ValueError("startup and cooldown must be positive")
    if policy.overlap_pct > 100:
        raise ValueError("overlap percentage must be between 0 and 100")

    active = count(sample.get("active"), "active")
    ready = count(sample.get("ready"), "ready")
    empty = count(sample.get("empty_ready"), "empty_ready")
    if not empty <= ready <= active:
        raise ValueError("expected empty_ready <= ready <= active")
    sampled_at = count(sample.get("sampled_at"), "sampled_at")
    age = now - sampled_at
    horizon = max(policy.horizon_s, policy.startup_s)
    result = dict(dry_run=True, active=active, ready=ready, sample_age_s=age, horizon_s=horizon)
    if age < 0 or age > policy.max_age_s or sample.get("complete") is not True:
        # Never treat missing telemetry as zero demand or declare spare capacity.
        return dict(result, action="hold", target=active, reason="untrusted_sample")

    domains = placement(sample, (active, ready, empty))
    stable_since = sample.get("surplus_since")
    if stable_since is not None and count(stable_since, "surplus_since") > sampled_at:
        raise ValueError("surplus_since cannot follow sampled_at")

    rides = sample.get("rides")
    if not isinstance(rides, list):
        raise ValueError("rides must be a list")
    seen = set()
    demand = largest = live = refused = reserve = 0
    for ride in rides:
        if not isinstance(ride, dict):
            raise ValueError("expected a ride record")
        key = ride.get("key")
        if not isinstance(key, str) or not key.strip() or key in seen:
            raise ValueError("each ride requires a unique non-empty key")
        seen.add(key)
        state = ride.get("state")
        if state not in ("immediate", "scheduled", "active", "cancelled", "ended"):
            raise ValueError("invalid ride state")
        current = count(ride.get("live"), "live")
        overlap = count(ride.get("overlap", 0), "overlap")
        if overlap > current:
            raise ValueError("overlap must be a subset of live streams")
        predicted = count(ride.get("predicted"), "predicted")
        denied = count(ride.get("refused"), "refused")
        rate = count(ride.get("arrivals_per_min"), "arrivals_per_min")
        live += current
        expected = current
        if state not in ("cancelled", "ended"):
            if state == "scheduled":
                until = count(ride.get("starts_at"), "starts_at") - now
                if until > horizon or (until < -policy.late_grace_s and not current):
                    predicted = 0
            # Rates start at the sample time. Count entrants over telemetry
            # age plus provisioning latency. Predicted attendance includes them.
            arrivals = ceil_div(rate * (policy.startup_s + age), 60)
            # Count existing overlap once, with a floor for additional sockets
            # that could be present while old connections are timing out.
            normal = max(predicted, current - overlap + denied + arrivals)
            extra = max(overlap, ceil_div(normal * policy.overlap_pct, 100))
            expected = normal + extra
            reserve += extra - overlap
            refused += denied
        demand += expected
        largest = max(largest, expected)

    needed = max(1, ceil_div(demand, SLOTS), ceil_div(largest, RIDE_SLOTS))
    result.update(live=live, forecast=demand, refused=refused, extra_overlap_slots=reserve,
                  failure_scope="domain" if domains else "replica")
    if len(domains) == 1:
        # Adding processes in this domain cannot protect against its loss.
        return dict(result, action="hold", target=active, reason="need_another_domain",
                    surviving_slots=0, surviving_ride_slots=0)
    survivors = max(0, ready - 1)
    required = max(MIN_REPLICAS, needed + 1)
    drain_index = None
    if domains:
        # D domains can keep at most (D-1)/D of the fleet after the
        # largest loss. Also allow for skew we cannot undo by adding tasks.
        largest_active = max(row[0] for row in domains)
        survivors = ready - max(row[1] for row in domains)
        balanced = ceil_div(needed * len(domains), len(domains) - 1)
        required = max(MIN_REPLICAS, balanced)
        if active - largest_active < needed:
            required = max(required, needed + largest_active)
        result.update(domain_count=len(domains), largest_ready_loss=ready - survivors)
        if empty:
            # Removing an empty replica from the largest eligible domain
            # maximizes remaining capacity after a subsequent domain loss.
            candidate = max((i for i, row in enumerate(domains) if row[2]),
                            key=lambda i: domains[i][1])
            loss_after_drain = max(row[1] - int(i == candidate) for i, row in enumerate(domains))
            if ready - 1 - loss_after_drain >= needed:
                drain_index = candidate
    # A refusal may indicate routing skew even below fleet-wide capacity.
    # Request at most one extra warm replica for this signal alone.
    if refused:
        required = max(required, ready + 1)
    result.update(required=required, ready_deficit=max(0, required - ready, needed - survivors),
                  surviving_slots=survivors * SLOTS, surviving_ride_slots=survivors * RIDE_SLOTS)

    target = active
    action = "hold"
    if active < required:
        target, action, reason = required, "scale_up", "capacity"
    elif ready < active:
        reason = "await_readiness"
    elif active == required:
        reason = "at_target"
    elif empty == 0:
        reason = "no_empty_replica"
    elif domains and drain_index is None:
        reason = "unsafe_drain"
    elif stable_since is None or sampled_at - stable_since < policy.cooldown_s:
        reason = "cooldown"
    else:
        target, action, reason = active - 1, "drain_one", "sustained_surplus"
        if domains:
            # The index identifies a domain in the current sample only.
            result["drain_domain_index"] = drain_index
    return dict(result, target=target, action=action, reason=reason)


class CapacityObserver:
    """Derive continuous surplus only from consecutive fresh observations.

    Each instance follows a single fleet. An operator still has to confirm
    readiness and exclude the chosen empty replica from new connections.
    """

    def __init__(self, policy=Policy()):
        self.policy = policy
        self.last = None
        self.active = None
        self.since = None
        self.domains = None

    def observe(self, sample, now):
        if not isinstance(sample, dict):
            raise ValueError("expected one aggregate sample")
        stamp = count(sample.get("sampled_at"), "sampled_at")
        # Do not trust a pre-populated cooldown in a live sequence. A missing
        # sample, process restart or topology change starts a fresh interval.
        previous = self.last
        if (previous is None or not 0 < stamp - previous <= self.policy.max_age_s
                or self.active != sample.get("active") or self.domains != sample.get("domains")):
            self.since = None
        decision = plan(dict(sample, surplus_since=self.since), now, self.policy)
        if previous is not None and stamp <= previous:
            return dict(decision, action="hold", target=decision["active"], reason="out_of_order")
        if decision["reason"] == "untrusted_sample":
            self.last = self.since = None
            return decision
        self.last = stamp
        self.active = decision["active"]
        self.domains = [dict(row) for row in sample["domains"]] if "domains" in sample else None
        if decision["reason"] == "cooldown":
            if self.since is None:
                self.since = stamp
            decision["surplus_seconds"] = stamp - self.since
        else:
            self.since = None
        return decision


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sample", type=argparse.FileType("r"), help="aggregate JSON file or - for stdin")
    parser.add_argument("--now", type=int, help="UTC Unix seconds for replay, defaults to current time")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--follow", action="store_true", help="read JSON lines, one fleet snapshot per observation")
    mode.add_argument("--replay", action="store_true", help="evaluate recorded JSON lines at each recorded observed_at")
    for field, default in vars(Policy()).items():
        parser.add_argument("--" + field.replace("_", "-"), type=int, default=default)
    args = parser.parse_args()
    if args.now is not None and (args.follow or args.replay):
        parser.error("--now is only for a single sample")
    policy = Policy(**{field: getattr(args, field) for field in vars(Policy())})
    try:
        if args.follow or args.replay:
            observer = CapacityObserver(policy)
            for line in args.sample:
                sample = json.loads(line)
                if not isinstance(sample, dict):
                    raise ValueError("expected one aggregate sample per line")
                now = count(sample.get("observed_at"), "observed_at") if args.replay else int(time.time())
                result = observer.observe(sample, now)
                print(json.dumps(result, sort_keys=True), flush=True)
            return 0
        sample = json.load(args.sample)
        result = plan(sample, int(time.time()) if args.now is None else args.now, policy)
    except (ValueError, OSError) as error:
        print(f"Invalid input: {error}", file=sys.stderr)
        return 2
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
