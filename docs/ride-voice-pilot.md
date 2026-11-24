# Native ride voice pilot

Confirmed riders can join a LiveKit voice room from the RiderSync live map during an active ride. Joining connects the listener with a muted microphone. Riders explicitly enable the microphone and can mute or leave at any time. Moving away from the map, backgrounding the app, losing verified access, or reconnecting ends the call. The route and location sharing stay independent of voice.

## Configure a test deployment

Create a dedicated LiveKit Cloud test project. Set `LIVEKIT_URL` to its secure WebSocket origin and store `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in the ride service's secret configuration. Deploy the ride service with these values. Voice admission requires the shared auth and ride database so the ride service can verify active accounts during admission and revocation.

The ride service issues 90-second admission tokens for one ride. Grants are limited to subscribing and publishing microphone audio. The app periodically verifies eligibility during calls. The ride service checks the Cloud roster on a 30-second schedule, revokes departed participants' tokens, and closes rooms for ended rides. Confirm the observed revocation delay in the pilot. Use the dedicated project for RiderSync rooms and leave recording disabled. [Access tokens and grants](https://docs.livekit.io/frontends/reference/tokens-grants/) · [Room service API](https://docs.livekit.io/reference/other/roomservice-api/)

## Build on Android or iOS

The voice build adds native WebRTC libraries. Prepare an isolated copy so the ordinary mobile build keeps its 25 MB ARM64 budget and baseline dependencies. The copy uses Flutter's documented legacy Kotlin compatibility option for an Android dependency. [Flutter Android Kotlin migration](https://docs.flutter.dev/release/breaking-changes/migrate-to-built-in-kotlin)

```sh
python3 mobile/tool/prepare_ride_voice.py /tmp/ridersync-native-voice
cd /tmp/ridersync-native-voice
flutter pub get
flutter run --target lib/ride_voice_main.dart \
  --dart-define=API_BASE_URL=https://your-test-gateway.example/api/v1
```

The generated **RiderSync Voice** app has a separate package and bundle ID so it can be installed alongside RiderSync. Provide signing and messaging configuration separately when needed. The local Android ARM64 release APK measured 40.3 MB. Measure the size of each distribution build. [LiveKit Flutter quickstart](https://docs.livekit.io/transport/sdk-platforms/flutter/)

## Verify before enabling for riders

Use disposable accounts and confirmed participants on both a physical Android phone and an iPhone. Use separate networks and helmet audio devices where applicable. Verify these journeys while stopped.

- Start an active ride. Join with both microphones muted, then enable one rider at a time and verify two-way audio.
- Deny microphone permission and confirm the app reports the failure. Rejoin muted after granting permission.
- Mute, leave the screen, background, change accounts, and interrupt connectivity. Confirm the other device stops hearing the disconnected microphone and rejoining starts muted.
- Remove a participant and end a ride. Verify new join requests are refused and the existing Cloud connection is removed. Record the measured delay.
- Try a pending or unrelated account, a cancelled ride, and two simultaneous rides. Verify only the intended riders can join the assigned room.
- Verify browser and standard mobile builds continue to open the live map. Keep the LiveKit project and production credentials scoped to the tested voice build.
