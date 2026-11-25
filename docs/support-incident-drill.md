# RiderSync support and incident drill

Customer support handles account questions, moderation and ride or rental problems. Support cases are reviewed by an assigned reviewer during staffed hours. Capacity and response times are unverified until the pilot. For urgent danger, use local emergency services. A RiderSync support case does not contact responders.

| Situation | First owner | Initial action |
| --- | --- | --- |
| Privacy breach, unsafe workflow or widespread outage | On-call incident lead named before the pilot | Protect users, contain the affected feature and tell the support lead what to communicate |
| Harassment or misuse affecting a participant | Assigned moderation reviewer with no conflict on the report | Review authorized context and apply ride-specific removal where appropriate |
| Failed pickup, inaccessible ticket or booking dispute | Assigned support reviewer | Verify the transaction with authorized records and communicate next steps to the reporter |
| Account help and ordinary defects | Assigned support reviewer | Acknowledge the case and route confirmed defects to the service owner |

## Staging drill

1. Assign an incident lead, database operator, support reviewer and recorder. Record the deployed commit, migration versions, backup timestamp and staging-only fixture IDs.
2. File synthetic cases from separate accounts for harassment, failed pickup and a stalled critical journey. Confirm the unrelated account and reported party cannot read the report. Use a second reviewer to check exclusion and appeal behavior. Record actual times to acknowledgment, ownership and the first useful update.
3. Capture approved before-and-after fixture counts for rides, tickets, bookings, support cases and account-removal state. Restore a staging backup into a new isolated database using the same database major version and extensions as the backup. Disable external delivery in the restored application. Compare counts and a representative recorded state for each flow, then verify that access checks and revocations still hold. Never point a restore rehearsal at a database serving users.
4. On staging, remove access to a disposable dependency. Verify the gateway check and the affected service readiness probe separately. Record the first alert and show which rider journey fails. Restore connectivity and record recovery time. Capture any gap between health checks and the user-visible failure.
5. Rehearse rolling back the application to the previous known revision against the restored schema. If the old revision is incompatible with migrated data, rehearse a forward fix or restore into an isolated recovery environment. Check readiness and the affected journeys before marking recovery.
6. Draft an incident acknowledgment, an update and a resolution. State the observed impact, affected capabilities, any confirmed workaround, and the next update time. Use synthetic data and keep private case evidence out of messages and issue bodies.
7. Record backup age, time to usable restore, time to detect, time to first update, recovery time and unresolved defects. Record an owner for each failure. Keep the public-launch gate open until staging evidence and reviewer availability are recorded.

Use the [deployment guide](HOSTING_STEP_BY_STEP.md) for the current backup and rollback procedures. The drill above requires a verified staging environment and named operators.

### Check the support route

Supply a current access token for a dedicated synthetic, non-admin staging account through the `RIDERSYNC_SUPPORT_PROBE_TOKEN` environment variable. Use a secret source with token renewal and keep the account's support history empty for regular checks.

```sh
python3 mobile/tool/support_route_probe.py "$STAGING_GATEWAY_ORIGIN"
```

The probe reports gateway liveness and authenticated support access separately. It exits nonzero on either failure and distinguishes rejected credentials from a timed-out response. The JSON output contains status and timing only. During the drill, capture the result before the outage, during the outage and after rollback.

## Local rehearsal

Use the same local images as the [mobile backend checks](../mobile/README.md). Retain the Docker image ID of the last verified auth deployment before rebuilding the current test image.

```sh
python3 mobile/tool/support_recovery_drill.py \
  --previous-auth-image "$PREVIOUS_AUTH_IMAGE_ID" \
  --report /tmp/ridersync-support-recovery.json
```

The rehearsal creates a disposable database and synthetic accounts, restores a PostgreSQL archive into a separate database, then checks reviewer privacy and appeal state through the previous auth image. It records the difference between a healthy gateway and a failing support request during an outage. The report includes measured local timings and incident message drafts. Record hosted monitoring, staffing and recovery timings separately during the staging drill.
