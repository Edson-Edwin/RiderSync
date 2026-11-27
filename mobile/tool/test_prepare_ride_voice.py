import plistlib
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from prepare_ride_voice import MOBILE, prepare


class RideVoiceBuildTest(unittest.TestCase):
    def test_voice_build_isolated_from_the_ordinary_mobile_app(self):
        with TemporaryDirectory() as tmp:
            output = Path(tmp) / 'voice'
            prepare(MOBILE, output)

            self.assertNotIn('livekit_client', (MOBILE / 'pubspec.yaml').read_text())
            self.assertIn('livekit_client: 2.14.0', (output / 'pubspec.yaml').read_text())
            entrypoint = output / 'lib/ride_voice_main.dart'
            self.assertIn('package:livekit_client/', entrypoint.read_text())
            self.assertIn('applicationId = "io.ridersync.mobile.voice"',
                          (output / 'android/app/build.gradle.kts').read_text())
            self.assertIn('android.permission.RECORD_AUDIO',
                          (output / 'android/app/src/main/AndroidManifest.xml').read_text())
            self.assertIn('android.builtInKotlin=true', (MOBILE / 'android/gradle.properties').read_text())
            self.assertIn('android.builtInKotlin=false', (output / 'android/gradle.properties').read_text())
            self.assertIn('id("org.jetbrains.kotlin.android")',
                          (output / 'android/app/build.gradle.kts').read_text())
            app_info = plistlib.loads((output / 'ios/Runner/Info.plist').read_bytes())
            self.assertEqual('RiderSync Voice', app_info['CFBundleDisplayName'])
            self.assertIn('NSMicrophoneUsageDescription', app_info)
            project = (output / 'ios/Runner.xcodeproj/project.pbxproj').read_text()
            self.assertIn('RIDERSYNC_BUNDLE_ID = io.ridersync.mobile.voice;', project)
            self.assertIn('RIDERSYNC_BUNDLE_ID = io.ridersync.mobile.voice.qa;', project)
            self.assertTrue((output / 'ios/prepare_resources.py').is_file())
