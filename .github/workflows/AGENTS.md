# GitHub Actions workflows

Read a changed job together with its callers, `needs`, permissions, and final status job. `ci.yml` derives service selection from [path filters](../ci-paths.yaml) and the [CI planner](../../scripts/ci/plan.py). `mobile-qa.yml` has separate triggers, Android API 31 and 35 jobs, and an unsigned iOS smoke job. Relevant PRs exercise one iPhone. Scheduled and manual runs exercise the wider matrix serially. Check both workflows when changing shared build inputs.

- Keep PR validation read-only, pin third-party actions to reviewed revisions, and scope secrets to the steps and environment that consume them. Keep the GPS deployment restricted to the enabled Catalyst environment and the current tested revision of main.
- When adding a job, update its filters and aggregate status dependencies together. Test an affected change and an unrelated change, including a failed selected job and a legitimately skipped job.
- From the repository root run `python3 -m unittest discover -s scripts/ci -p 'test_*.py'` with PyYAML installed. For workflow syntax run the actionlint check used by `test-pipeline` in `ci.yml`. Validate deployment wiring separately with `python3 scripts/ci/validate-hybrid.py` when the manifest or release path changes.
- Use the existing timeouts, concurrency groups, dependency caches and failure artifacts when extending a lane. Keep credentials and private device fixtures out of uploads. In the PR, identify which checks ran locally and which hosted jobs completed.
