#!/usr/bin/env python3
"""Prepare a separate Flutter checkout for the optional native ride voice build."""

import argparse
from pathlib import Path
import plistlib
import shutil


MOBILE = Path(__file__).resolve().parents[1]
SDK_VERSION = '2.14.0'
MICROPHONE_DESCRIPTION = 'Let accepted riders hear you after you enable the microphone in ride voice.'


def prepare(source: Path, output: Path) -> None:
    source = source.resolve()
    output = output.resolve()
    if source == output or source in output.parents:
        raise ValueError('Use an output directory outside the mobile source tree.')

    output.mkdir(parents=True)
    try:
        ignore = shutil.ignore_patterns(
            'build', '.gradle', 'ephemeral', '.symlinks', 'Pods', 'local.properties',
            'Generated.xcconfig', 'flutter_export_environment.sh', 'google-services.json',
            'GoogleService-Info.plist', 'key.properties', '*.jks', '*.keystore', '*.p12',
            '*.mobileprovision', '*xcuserdata',
        )
        for directory in ('android', 'ios', 'lib', 'assets'):
            shutil.copytree(source / directory, output / directory, ignore=ignore)
        for filename in ('analysis_options.yaml', 'pubspec.yaml', 'pubspec.lock'):
            shutil.copy2(source / filename, output / filename)

        (output / 'tool').mkdir()
        shutil.copy2(source / 'tool/ios_archive.py', output / 'tool/ios_archive.py')

        pubspec = output / 'pubspec.yaml'
        text = pubspec.read_text()
        if text.count('\ndependencies:\n') != 1:
            raise ValueError('The mobile pubspec has an unexpected dependency layout.')
        pubspec.write_text(text.replace('\ndependencies:\n', f'\ndependencies:\n  livekit_client: {SDK_VERSION}\n'))
        shutil.copy2(source / 'tool/ride_voice_main.dart.template', output / 'lib/ride_voice_main.dart')

        manifest = output / 'android/app/src/main/AndroidManifest.xml'
        text = manifest.read_text()
        marker = '    <uses-permission android:name="android.permission.INTERNET" />'
        if text.count(marker) != 1:
            raise ValueError('The Android manifest has an unexpected Internet permission layout.')
        permissions = ('RECORD_AUDIO', 'ACCESS_NETWORK_STATE', 'CHANGE_NETWORK_STATE', 'MODIFY_AUDIO_SETTINGS')
        lines = [f'    <uses-permission android:name="android.permission.{permission}" />' for permission in permissions]
        lines += [f'    <uses-permission android:name="android.permission.{permission}" android:maxSdkVersion="30" />'
                  for permission in ('BLUETOOTH', 'BLUETOOTH_ADMIN')]
        manifest.write_text(text.replace(marker, '\n'.join([marker, *lines]))
                            .replace('android:label="RiderSync"', 'android:label="RiderSync Voice"'))

        gradle = output / 'android/app/build.gradle.kts'
        text = gradle.read_text()
        application_id = 'applicationId = "io.ridersync.mobile"'
        flutter_plugin = '    id("dev.flutter.flutter-gradle-plugin")'
        if text.count(application_id) != 1 or text.count(flutter_plugin) != 1:
            raise ValueError('The Android application ID or plugin configuration could not be isolated.')
        gradle.write_text(text.replace(application_id, 'applicationId = "io.ridersync.mobile.voice"')
                          .replace(flutter_plugin, '    id("org.jetbrains.kotlin.android")\n' + flutter_plugin)
                          + '\nkotlin {\n    compilerOptions {\n'
                          + '        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)\n'
                          + '    }\n}\n')
        properties = output / 'android/gradle.properties'
        text = properties.read_text()
        kotlin = 'android.builtInKotlin=true'
        if text.count(kotlin) != 1:
            raise ValueError('The Android Kotlin compatibility flag could not be isolated.')
        # A LiveKit transitive plugin still applies the legacy Kotlin plugin.
        properties.write_text(text.replace(kotlin, 'android.builtInKotlin=false'))

        info = output / 'ios/Runner/Info.plist'
        properties = plistlib.loads(info.read_bytes())
        properties['CFBundleDisplayName'] = 'RiderSync Voice'
        properties['NSMicrophoneUsageDescription'] = MICROPHONE_DESCRIPTION
        info.write_bytes(plistlib.dumps(properties, sort_keys=False))

        xcode = output / 'ios/Runner.xcodeproj/project.pbxproj'
        text = xcode.read_text()
        bundle_id = 'RIDERSYNC_BUNDLE_ID = io.ridersync.mobile'
        if bundle_id + ';' not in text:
            raise ValueError('The iOS bundle identifier could not be isolated.')
        xcode.write_text(text.replace(bundle_id, bundle_id + '.voice'))
    except (OSError, ValueError):
        shutil.rmtree(output)
        raise


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='A new isolated output directory outside mobile')
    args = parser.parse_args()
    try:
        prepare(MOBILE, args.output)
    except (OSError, ValueError) as error:
        parser.exit(1, f'Could not prepare the voice build: {error}\n')
    print(f'Prepared native ride voice source at {args.output.resolve()}')


if __name__ == '__main__':
    main()
