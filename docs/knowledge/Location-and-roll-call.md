---
tags: [gps, roll-call, checkpoint, attendance, privacy, reconnect]
---
# Location and roll call

At a fuel stop, the leader needs to know who is accounted for. The ride service records RSVP, departure, checkpoint and finish separately. The age of a location update tells the leader when a device reported. An explicit check-in or a manager's direct confirmation establishes attendance for that stop.

A rider can join late or leave early. A removed member may still require accounting during an active ride. For a manual confirmation of another rider, check that the acting organizer, affected rider and verification note survive in the history. Use event order and the current checkpoint when investigating a retry.

**Check the mistake that matters.** Give an unconfirmed rider a recent GPS observation. Open the checkpoint as the leader. The rider should still need confirmation. Then record a direct confirmation and verify the actor and checkpoint. For launch evidence, time the group at a stationary stop on two real rides. See [Verification and field evidence](Verification-and-evidence.md).

## Evidence

- [Roll-call service](../../services/ride-service/src/main/java/com/ridersync/rides/service/RideRollCallService.java) `OPEN_CHECKPOINT`
- [Ride visibility and attendance tests](../../services/ride-service/src/test/java/com/ridersync/rides/RideExposureIntegrationTest.java) `/roll-call`
- [Club pilot procedure](../ride-roll-call.md) `Two-ride pilot`
