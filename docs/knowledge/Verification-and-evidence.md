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
| CI selects the correct work for a change | Run the planner tests, inspect the filtered paths, then verify the hosted workflow when the claim concerns a hosted runner. |

For a small local CI check, run this from the repository root:

```sh
python3 -m unittest discover -s scripts/ci -p 'test_*.py'
```

Record the revision and any relevant working-tree changes, the exact command, outcome, and environment. Record skips and fixture boundaries. Keep measured runtimes comparable by recording workload, units and device or host. The mobile QA guide describes the separate backend, device, visual and packaging lanes.

Pushes and pull requests run affected service tests, frontend unit checks and builds, CI tooling checks, and fast Flutter checks. For both Playwright projects and cross-service Docker journeys, select **Actions → RiderSync CI → Run workflow** on the branch to verify. For Android API 31 and 35, the wider iOS simulator matrix, mobile browser visuals and the APK size gate, run **Actions → Mobile QA → Run workflow**. A manual run uses the selected branch. The GPS deployment option is off by default. Security continues to scan dependencies and secrets on pushes and PRs and scans all service images weekly.

For a push to `main` or `microservices`, CI, Mobile QA and Security can reuse a successful run from the other branch. The run must have started within the last two hours, have tested the same commit in this repository, and have recorded a successful step for the same test selection. The selector or source scan job summary links to the run with the original results and artifacts. Missing or stale evidence triggers fresh checks. Pull requests, scheduled runs and manual dispatches use their normal checks.

Matching pushes normally share a queue for each workflow. Distinct commits can run concurrently on the two release branches. When Catalyst GPS deployment is enabled, CI retains a queue per branch to preserve deployment order. In that mode two simultaneous pushes can both run CI before either has finished. Main evaluates deployment eligibility independently of test reuse.

The iPhone installation marker lives in an Application Support directory excluded from backup. Reinstall and backup restore can leave Keychain records behind. Verify a normal update retains the signed-in account, then restore onto a different device and verify that the old private pack and session are inaccessible.

## Evidence

- [CI planner](../../scripts/ci/plan.py) `def plan(`
- [CI planner tests](../../scripts/ci/test_pipeline.py) `unittest`
- [iOS simulator and signed device gates](../../mobile/QA.md) `## iPhone release`
- [Mobile QA commands and evidence](../../mobile/QA.md) `backend`
