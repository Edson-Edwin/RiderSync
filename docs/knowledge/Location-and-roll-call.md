---
tags: [gps, roll-call, checkpoint, attendance, privacy, reconnect]
---
# Location and roll call

At a fuel stop, the leader needs to know who is accounted for. The ride service records RSVP, departure, checkpoint and finish separately. The age of a location update tells the leader when a device reported. An explicit check-in or a manager's direct confirmation establishes attendance for that stop.

A rider can join late or leave early. A removed member may still require accounting during an active ride. For a manual confirmation of another rider, check that the acting organizer, affected rider and verification note survive in the history. Use event order and the current checkpoint when investigating a retry.

**Check the mistake that matters.** Give an unconfirmed rider a recent GPS observation. Open the checkpoint as the leader. The rider should still need confirmation. Then record a direct confirmation and verify the actor and checkpoint. For launch evidence, time the group at a stationary stop on two real rides. See [Verification and field evidence](Verification-and-evidence.md).

Foreground tracking uses a scoped stream with an authorized snapshot on recovery. A named pulse indicates transport activity only. The compact option omits the current ride ID and zero heading or speed. An offline event retains the age of the original observation. A sharing stop supersedes an equal-time observation. Run the [multi-ride workload](../../tests/load/README.adoc) separately from device and carrier trials.

Hiding the web page closes the viewer stream and removes peer markers. On return, the client requests an authorized snapshot before reopening the stream. The rider's sharing controls govern GPS publication independently. On mobile, a stationary observation still updates expiry and ordering even when the map can skip drawing another frame. The native GPS subscription stops on an account change or denied sharing.

## Shared location state

Local Compose enables the coordinated authority. Hosted migration templates leave it off until all four services are ready. In this mode, web and mobile send one observation to realtime with a sharing session created by an explicit start. The GPS compatibility upload forwards to realtime. A delayed Rides snapshot POST never writes coordinates. Roll call checkpoints only observation times. A stopped session cannot restart by retrying a position. A new client must explicitly start another session. Membership removal closes the rider's streams and clears the shared position.

With `compact=1&batch=2`, the live stream can group fresh fixes in a single event. Stops and offline observations retain the full representation. Repair uses a 30-second index of changed rider IDs with no coordinates. Newly connected clients always reauthorize and recover current state. See the [operating guide](../authority-qualification.adoc) and [roll-call integration](../../services/ride-service/realtime-authority.adoc).

## Evidence

- [Roll-call service](../../services/ride-service/src/main/java/com/ridersync/rides/service/RideRollCallService.java) `OPEN_CHECKPOINT`
- [Ride visibility and attendance tests](../../services/ride-service/src/test/java/com/ridersync/rides/RideExposureIntegrationTest.java) `/roll-call`
- [Club pilot procedure](../ride-roll-call.md) `Two-ride pilot`
