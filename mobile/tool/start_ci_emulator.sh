#!/usr/bin/env bash
# Dedicated hosted-runner emulator; never targets a developer's existing AVD.
set -euo pipefail
: "${ANDROID_HOME:?Android SDK is required}"
: "${QA_ANDROID_API:=35}"
case "$QA_ANDROID_API" in 31|35) ;; *) echo 'Supported QA APIs: 31, 35' >&2; exit 2 ;; esac
test -e /dev/kvm || { echo 'KVM is required for the CI device lane.' >&2; exit 1; }
sudo chmod a+rw /dev/kvm
sdkmanager="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
avdmanager="$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager"
image="system-images;android-$QA_ANDROID_API;google_apis;x86_64"
set +o pipefail
yes | "$sdkmanager" --licenses > /dev/null
license_status=${PIPESTATUS[1]}
set -o pipefail
test "$license_status" -eq 0
"$sdkmanager" 'platform-tools' 'emulator' "platforms;android-$QA_ANDROID_API" "$image"
# The Java AVD manager and the native emulator can resolve different default
# user directories on hosted Linux images. Give both the same fresh AVD root.
export ANDROID_AVD_HOME
ANDROID_AVD_HOME=$(mktemp -d "${RUNNER_TEMP:-/tmp}/ridersync-avd.XXXXXXXX")
printf 'no\n' | "$avdmanager" create avd --name ridersync-ci --package "$image" --force
if ! "$ANDROID_HOME/emulator/emulator" -list-avds | grep -Fxq ridersync-ci; then
  echo "Emulator cannot find the AVD created in $ANDROID_AVD_HOME." >&2
  exit 1
fi
mkdir -p mobile/build/qa/device-diagnostics
"$ANDROID_HOME/emulator/emulator" -avd ridersync-ci -port 5554 -no-window -no-audio \
  -no-boot-anim -no-snapshot -gpu swiftshader_indirect -memory 2048 \
  > mobile/build/qa/device-diagnostics/emulator.log 2>&1 &
emulator_pid=$!
adb="$ANDROID_HOME/platform-tools/adb"
for attempt in $(seq 1 120); do
  if ! kill -0 "$emulator_pid" 2>/dev/null; then
    cat mobile/build/qa/device-diagnostics/emulator.log >&2
    echo 'Emulator exited before Android finished booting.' >&2
    exit 1
  fi
  if [ "$("$adb" -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; then
    "$adb" -s emulator-5554 shell input keyevent 82
    "$adb" -s emulator-5554 shell settings put global window_animation_scale 0
    "$adb" -s emulator-5554 shell settings put global transition_animation_scale 0
    "$adb" -s emulator-5554 shell settings put global animator_duration_scale 0
    exit 0
  fi
  sleep 2
done
echo 'Emulator failed to boot within four minutes.' >&2
exit 1
