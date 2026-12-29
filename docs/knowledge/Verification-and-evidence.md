---
tags: [testing, qa, ci, playwright, android, offline, benchmark, evidence]
---
# Verification and field evidence

Pick a test whose observation can disprove the claim. A pure rule or component failure usually has a cheap local regression. When the claim depends on another account, persisted data, a phone radio or a provider, include that boundary in the evidence.

| Claim | Discriminating check |
| --- | --- |
| Summarizing a message preserves its unread state | Observe the sender's receipts in a second session after the recipient opens the summary and after a refresh. [Chat and receipts](Chat-and-receipts.md) |
| Cached stops are usable after a loss of connectivity | Check the ordered stops after a fresh app start, then separately verify airplane mode and reconnection on a phone. |
| A club can account for riders faster | Measure actual stops with a real group. [Roll call](Location-and-roll-call.md) |
| A busy ride recovers from losing a realtime replica | Use the [capacity and recovery workload](../../tests/load/README.adoc) with a bounded, disposable group. Record final uploads, missed intermediate observations, latest positions at each viewer, reconnect time and the CPU/memory limits. |
| CI selects the correct work for a change | Run the planner tests, inspect the filtered paths, then verify the hosted workflow when the claim concerns a hosted runner. |

For a small local CI check, run this from the repository root:

```sh
python3 -m unittest discover -s scripts/ci -p 'test_*.py'
```

Record the revision and any relevant working-tree changes, the exact command, outcome, and environment. Record skips and fixture boundaries. Keep measured runtimes comparable by recording workload, units and device or host. The mobile QA guide describes the separate backend, device, visual and packaging lanes.

## Resource comparisons

The [live qualification review](../live-qualification.adoc) separates transport delivery, deliberate failures, rendering and device evidence. The [resource comparison](../energy-review.adoc) includes paired offline Android measurements and a second server baseline. Use the same binary limits, workload and client version in each arm. Verify the entire payload against the expected moving fix before counting delivery. The [stack sampler](../../scripts/testing/benchmark_stack.py) reads Linux cgroups for isolated local Compose projects and only uses locally built images. Record the image identities and excluded providers. Use the [route inventory](../release-routes.md) before treating any endpoint as available in a hosted environment.

## Evidence

- [CI planner](../../scripts/ci/plan.py) `def plan(`
- [CI planner tests](../../scripts/ci/test_pipeline.py) `unittest`
- [Mobile QA commands and evidence](../../mobile/QA.md) `backend`
- [Realtime workload](../../tests/load/websocket-load.js) `latest_missed`
