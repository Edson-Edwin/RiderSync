# Realtime capacity dry run

Use [the local planner](../scripts/live_scaling.py) to estimate the paid hybrid
realtime replica count from aggregate telemetry. It reads JSON from a file
or stdin and prints recommendations without network calls or infrastructure
changes. A single snapshot uses the operator's surplus history. In
[`--follow` and `--replay`](#continuous-decisions-and-replay) modes the
process measures continuous surplus in memory.

The [Go hub](../services/websocket-service/hub.go) admits 256 streams per
replica. The [paid configuration](HYBRID_DEPLOYMENT.md) permits 128 per ride
on each replica. At 80% utilization, round down to 204 total and 102 per ride
per replica. Reserve the largest failure domain, with a minimum of two replicas.
Without placement data, the planner can model only a single replica loss.
A deployment with different limits needs a separate calculation.

## Replay the 1,000-rider peak

Run from the repository root with Python 3. The example models 100 predicted
viewers and 30 already connected in each of ten groups. Six replicas are
currently ready across three independent hosts. Allow another 5% of viewers
to have a second open connection during a handoff.

```sh
python3 - <<'PY' | python3 scripts/live_scaling.py - --now 10000 --overlap-pct 5
import json
print(json.dumps({
    "active": 6, "ready": 6, "empty_ready": 0, "sampled_at": 10000,
    "domains": [{"active": 2, "ready": 2, "empty_ready": 0}] * 3,
    "complete": True, "surplus_since": None,
    "rides": [
        {"key": str(i), "state": "scheduled", "starts_at": 10180,
         "live": 30, "predicted": 100, "arrivals_per_min": 10, "refused": 0}
        for i in range(10)
    ]
}))
PY
python3 -m unittest discover -s scripts/testing -p 'test_live_scaling.py'
```

The forecast is 1,050 streams. Place one additional replica on each host
before the rides start. Six surviving replicas can handle 175 streams each
if connections are balanced. A loss before prewarming leaves only 816 slots.

| Failure modeled | Placement | Slots after loss | Fits 1,000 | Fits 1,050 |
| --- | --- | ---: | --- | --- |
| Single replica | Six replicas | 1,020 | Yes | No |
| One host | 2 + 2 + 2 | 816 | No | No |
| One host | 3 + 3 + 2 | 1,020 | Yes | No |
| One host | 3 + 3 + 3 | 1,224 | Yes | Yes |

The planner takes the larger of total demand divided by 204 and largest
ride demand divided by 102, rounding both up to whole surviving replicas.
It assumes new replicas can be placed in smaller domains. It also checks
whether the largest existing allocation would leave too few survivors.
Verify actual placement and recheck after startup. These numbers are
capacity arithmetic. Verify routing skew, CPU, RSS, Redis
capacity, egress, admission errors, reconnection and latency under load before
selecting a paid tier.

## Inputs

Times are UTC Unix seconds. Omit `--now` for the system clock. Use synthetic
ride keys only, without rider identifiers, locations or credentials.

| Field | Meaning |
| --- | --- |
| `sampled_at`, `complete` | Time of the oldest contributing metric and confirmation of full replica and ride coverage. Future, incomplete or stale samples hold the current count. Missing required counts or invalid values fail validation. |
| `active`, `ready`, `empty_ready` | Total allocated replicas including starters, healthy serving replicas, and the subset with zero streams. Count only one fleet. |
| `domains` | Optional ordered list of independent failure domains. Each must have `active`, `ready`, `empty_ready` and collectively match fleet totals. Include a zero row only for confirmed available capacity. One domain alone causes a hold. |
| `surplus_since` | Start of continuously measured surplus, or null if unknown. Reset after any scaling action, telemetry gap, refusal, readiness loss or interruption of surplus. |
| `rides` | One row per distinct ride, including every currently open stream and each anticipated ride within the forecast horizon. Use an empty array only with confirmed zero demand. |
| `key`, `state`, `starts_at` | Each key occurs once. States are `scheduled`, `immediate`, `active`, `cancelled` and `ended`. Scheduled rides require a start time. |
| `live`, `predicted` | All current streams including handoffs, and predicted concurrent streams excluding temporary overlap. Count multiple devices separately. |
| `overlap` | Optional subset of `live` that are extra handoff sockets. Defaults to zero. |
| `arrivals_per_min`, `refused` | Whole new streams per minute and distinct viewers still waiting after a capacity refusal. Exclude retries and authorization failures. |

The planner takes the maximum of predicted attendance and non-overlapping
live streams plus waiting viewers plus projected arrivals **per ride**.
It adds the larger of measured overlap and the `--overlap-pct` allowance
(0 to 100, default zero), rounded up per ride. `extra_overlap_slots`
counts only the additional allowance beyond measured overlap. Arrival
projection includes sample age and startup time. Scheduled attendance enters
the forecast up to `--horizon-s` (300 by default) ahead, always at least
`--startup-s` (120). Late scheduled rides keep their forecast for
`--late-grace-s` (900) or while still live. Immediate and active rides count
now. Cancelled and ended rides contribute only still-open streams.

## Acting on the result

- `scale_up` means the active fleet falls short of either total or largest
  ride demand after reserving one failure. Fresh refusals also request a
  floor of one above the ready count. Check load-balancer skew before
  repeating this step, especially if the same viewers continue to be refused.
- `hold` distinguishes normal operation from outstanding readiness, missing
  surplus evidence, unavailable empty replicas and untrusted metrics. Reject
  observations older than `--max-age-s` (30). Investigate missing coverage
  or stalled starters before relying on the reported target.
- `drain_one` requires all replicas ready, at least one empty, no outstanding
  refusals and continuous excess capacity for `--cooldown-s` (600). Exclude
  an empty replica in `drain_domain_index` (zero-based in this sample)
  from new admissions first. Without domain data select an empty replica
  directly. `unsafe_drain` means removing any available empty replica
  would compromise failure coverage. Recheck zero streams and
  one-loss capacity with fresh telemetry immediately before removal.
  Abort if conditions change. If a provider cannot select that replica,
  keep it running until safe draining is available.

Defaults are planning assumptions. Set startup to measured time from request
to readiness including provider scheduling delay. For Indian rides, convert
local departures to UTC before aggregation. Confirm staging capacity,
provider quotas, release rollback and the operating budget before changing
the [hybrid deployment](HYBRID_DEPLOYMENT.md).

## Continuous decisions and replay

Run `python3 scripts/live_scaling.py - --follow` with one complete JSON
snapshot per line, ordered by increasing `sampled_at`. The process uses the
host clock and emits one flushed JSON decision per sample. For offline
analysis use `--replay` and include the recorded `observed_at` time in each
row. These modes ignore any supplied `surplus_since` and measure continuous
surplus locally. Gaps longer than the maximum age, out-of-order samples,
unhealthy capacity, changed allocation or a scaling decision restart the
cooldown. A malformed line terminates the stream with an error. Stop consuming
recommendations if the process exits. Starting a fresh process requires a
fresh cooldown. The output remains a dry run until a hosting controller can
supply verified fleet samples, reserve capacity and safely drain an identified
empty replica. No operator credentials or customer identifiers are needed.

## Local trials

Use Linux, Python 3.11+, Go and local Docker with the disposable images
described in [the load guide](../tests/load/README.adoc). Set `CONTROL` and
`CANDIDATE` to immutable paths of the respective realtime executables.
From the repository root, build the same driver for both arms.

```sh
OUT=$(mktemp -d)
GOWORK=off go build -o "$OUT/driver" tests/load/peak/main.go
python3 scripts/testing/compare_live.py --control "$CONTROL" --candidate "$CANDIDATE" \
  --driver "$OUT/driver" --candidate-procs 1 --go-gc 60 --output "$OUT/trials.jsonl" > "$OUT/comparison.json"
python3 tests/load/realtime_peak.py --binary "$CANDIDATE" --driver "$OUT/driver" \
  --batch --authority --cap-replicas --procs 1 --go-gc 60 --window-ms 12 --rides 10 --replicas 9 \
  --rounds 30 --fail-after 8 --fail-replicas 3 --overlap-percent 5
```

The comparison alternates which arm runs first for five 20-second pairs
on six replicas capped at 0.5 CPU and 512 MiB each. Uploads run at 1 Hz
per rider with a 12 ms fanout window. The candidate enables the realtime
authority, starts one sharing session per rider and requests `batch=2`.
The tuned candidate runs with one Go scheduler thread per half-core
replica. The control uses two. To repeat the initial comparison with two
on both builds and default GC, omit `--candidate-procs 1 --go-gc 60`.
The GC target applies to both builds. The hosted template sets it to 60.
The driver accepts single objects and validates each compact tuple in a
single or grouped frame. It counts SSE location data framing once per line,
excluding heartbeat, HTTP and TLS overhead. RSS and CPU cover the realtime
processes only. Record the host, source revisions and environment separately.

Use `--soak` with a fresh output path for three 30-minute pairs. Use
`--report-only` with the same inputs and mode to recheck existing rows
against executable digests. Missing or mismatched trials, failed quality
checks or increases in median CPU, mean or peak RSS, bytes, p95 or p99 give a
nonzero exit. Review per-pair differences, ranges and the bootstrap interval
alongside these strict gates. Small samples give limited statistical power.
Stretch targets are reported separately.

The second command keeps 50 additional authenticated connections open
throughout the run without extra uploads, then stalls and kills three
colocated processes. The expected placement is 351 displaced streams and
175 per survivor. Compare planned placement with the observed affected
count, recovered count, maximum recovery time (5 s limit), cutover losses,
final positions and per-ride p95. This simulates deterministic routing on
loopback. It cannot certify a provider's routing, a network outage, Redis
failover, device battery usage or real-world latency in India.
