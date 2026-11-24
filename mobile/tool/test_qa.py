import base64
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET
import zipfile

from android_ui import UIError
from qa import Run, android_device_target, apk_evidence, coverage, main, native_evidence, test_events


class ReportingTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)

    def tearDown(self):
        self.temporary.cleanup()

    def test_machine_results_preserve_failure_skip_and_incomplete_cases(self):
        events = [
            {'type': 'testStart', 'test': {'id': 1, 'name': 'pass'}, 'time': 10},
            {'type': 'testDone', 'testID': 1, 'result': 'success', 'time': 210},
            {'type': 'testStart', 'test': {'id': 2, 'name': 'broken'}},
            {'type': 'error', 'testID': 2, 'error': 'state mismatch'},
            {'type': 'testDone', 'testID': 2, 'result': 'failure'},
            {'type': 'testStart', 'test': {'id': 3, 'name': 'omitted'}},
            {'type': 'testDone', 'testID': 3, 'result': 'success', 'skipped': True},
            {'type': 'testStart', 'test': {'id': 4, 'name': 'never completed'}},
        ]
        log = self.root / 'events.log'
        log.write_text('tool noise\n' + '\n'.join(json.dumps(event) for event in events))
        results = test_events(log)
        self.assertEqual([r['status'] for r in results], ['success', 'failure', 'skipped', 'incomplete'])
        self.assertEqual(results[1]['errors'], ['state mismatch'])
        self.assertEqual(results[0]['seconds'], .2)

    def test_coverage_deduplicates_lines_and_excludes_generated_proto(self):
        path = self.root / 'lcov.info'
        path.write_text('SF:lib/app.dart\nDA:1,1\nDA:2,0\nSF:lib/app.dart\nDA:1,2\n'
                        'SF:lib/proto/location.pb.dart\nDA:1,0\n')
        self.assertEqual(coverage(path)['percent'], 50)
        self.assertEqual(coverage(path)['lines'], 2)

    def test_empty_coverage_is_not_a_pass(self):
        path = self.root / 'lcov.info'
        path.write_text('')
        with self.assertRaises(ValueError):
            coverage(path)

    def test_nonzero_process_writes_failed_json_and_junit(self):
        run = Run(self.root / 'run', 'unit')
        with self.assertRaises(RuntimeError):
            run.command('fails', [sys.executable, '-c', 'raise SystemExit(3)'])
        self.assertEqual(run.data['stages'][0]['exit_code'], 3)
        self.assertEqual(run.data['stages'][0]['status'], 'failed')
        self.assertEqual(len(ET.parse(run.output / 'junit.xml').findall('.//failure')), 1)

    def test_zero_exit_without_machine_cases_is_not_a_pass(self):
        run = Run(self.root / 'run', 'unit')
        with self.assertRaises(RuntimeError):
            run.command('missing-tests', [sys.executable, '-c', 'print("no tests")'], machine=True)
        self.assertEqual(run.data['stages'][0]['status'], 'failed')

    def test_failing_flutter_process_keeps_individual_case_evidence(self):
        run = Run(self.root / 'run', 'unit')
        events = [{'type': 'testStart', 'test': {'id': 1, 'name': 'broken flow'}},
                  {'type': 'error', 'testID': 1, 'error': 'unexpected response'},
                  {'type': 'testDone', 'testID': 1, 'result': 'failure'}]
        script = 'import json; events=' + repr(events) + '; [print(json.dumps(e)) for e in events]; raise SystemExit(1)'
        with self.assertRaises(RuntimeError):
            run.command('flutter', [sys.executable, '-c', script], machine=True)
        self.assertEqual(run.data['tests'][0]['name'], 'broken flow')
        self.assertEqual(run.data['tests'][0]['errors'], ['unexpected response'])
        self.assertEqual(len(ET.parse(run.output / 'junit.xml').findall('.//failure')), 2)

    def test_preflight_failure_is_visible_in_junit(self):
        run = Run(self.root / 'run', 'device')
        run.data.update(status='failed', error='device disconnected')
        run.report()
        self.assertEqual(ET.parse(run.output / 'junit.xml').find('.//failure').get('message'), 'device disconnected')

    def test_apk_gate_rejects_debug_or_extra_architectures_and_large_files(self):
        path = self.root / 'app.apk'
        for name in ['lib/x86_64/libflutter.so', 'lib/arm64-v8a/libmaplibre.so', 'assets/kernel_blob.bin']:
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr('lib/arm64-v8a/libapp.so', b'compiled')
                archive.writestr(name, b'forbidden')
            with self.assertRaises(ValueError):
                apk_evidence(path, 25)
        with zipfile.ZipFile(path, 'w') as archive:
            archive.writestr('lib/arm64-v8a/libapp.so', b'compiled')
        self.assertEqual(apk_evidence(path, 25)['architectures'], ['arm64-v8a'])
        with self.assertRaises(ValueError):
            apk_evidence(path, .000001)


class AndroidDeviceTargetTests(unittest.TestCase):
    def test_discovers_the_hosted_sdk_adb_when_path_has_none(self):
        with tempfile.TemporaryDirectory() as sdk:
            adb = Path(sdk) / 'platform-tools' / 'adb'
            adb.parent.mkdir()
            adb.touch()
            adb.chmod(0o700)
            devices = 'List of devices attached\nemulator-5554\tdevice\nold-phone\toffline\n'
            with patch.dict(os.environ, {'ANDROID_HOME': sdk, 'PATH': ''}, clear=True), \
                    patch('qa.subprocess.check_output', return_value=devices) as listing:
                self.assertEqual(android_device_target(None, None), (str(adb), 'emulator-5554'))
            listing.assert_called_once_with([str(adb), 'devices'], text=True, timeout=15)

    def test_missing_adb_fails_before_dependency_or_backend_commands(self):
        with tempfile.TemporaryDirectory() as temporary, \
                patch('qa.discover_adb', side_effect=UIError('adb not found')), \
                patch('qa.Run.command') as command:
            output = Path(temporary) / 'report'
            self.assertEqual(main(['device', '--output', str(output)]), 1)
            command.assert_not_called()
            summary = json.loads((output / 'summary.json').read_text())
            self.assertEqual(summary['status'], 'failed')
            self.assertEqual(summary['error'], 'adb not found')

    def test_isolated_android_drive_uses_only_the_verified_built_package(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            sdk = root / 'sdk'
            adb = sdk / 'platform-tools/adb'
            aapt = sdk / 'build-tools/36.0.0/aapt'
            aapt.parent.mkdir(parents=True)
            aapt.touch(mode=0o700)
            state = root / 'build/local-device-backend/state.json'
            state.parent.mkdir(parents=True)
            state.write_text(json.dumps({'port': 18001}))
            apk = root / 'build/app/outputs/flutter-apk/app-debug.apk'
            for suffix in ('', '.qa'):
                with self.subTest(package_suffix=suffix):
                    output = root / ('qa' if suffix else 'regular')

                    def simulate(stage, args, *positional, **options):
                        if stage == 'android-qa-preflight':
                            installed = output / 'installed.log'
                            installed.write_text('')
                            return installed
                        if stage == 'backend-contracts':
                            manifest = {'backend_success': True, 'dart_defines': {}}
                            (output / 'backend-manifest.json').write_text(json.dumps(manifest))
                        if stage == 'android-qa-package':
                            self.assertEqual(args, [str(aapt), 'dump', 'badging', str(apk)])
                            badging = output / 'badging.log'
                            badging.write_text(f"package: name='com.example.roadsync_mobile{suffix}'\n")
                            return badging

                    with patch.dict(os.environ, {'RIDERSYNC_ANDROID_QA': '', 'ANDROID_HOME': str(sdk)}), \
                            patch('qa.MOBILE', root), \
                            patch('qa.android_device_target', return_value=(str(adb), 'physical-phone')), \
                            patch('qa.native_evidence', return_value={}), \
                            patch('qa.Run.command', side_effect=simulate) as command:
                        result = main(['device', '--skip-backend-build', '--flutter', 'flutter',
                                       '--output', str(output)])
                    stages = [call.args[0] for call in command.call_args_list]
                    self.assertLess(stages.index('android-qa-build'), stages.index('android-qa-package'))
                    self.assertEqual(stages[-1], 'usb-forward-cleanup')
                    forward = next(call.args[1] for call in command.call_args_list
                                   if call.args[0] == 'usb-forward')
                    self.assertIn('--no-rebind', forward)
                    if suffix:
                        self.assertEqual(result, 0)
                        drive = next(call.args[1] for call in command.call_args_list
                                     if call.args[0] == 'android-integration')
                        self.assertIn(f'--use-application-binary={apk}', drive)
                    else:
                        self.assertEqual(result, 1)
                        self.assertNotIn('android-integration', stages)


class NativeEvidenceTests(unittest.TestCase):
    checkpoints = [
        '01-authenticated-dashboard', '01-signed-out', '02-ride-membership',
        '02-chat-delivered', '03-event-joined-and-bookmarked',
        '04-garage-created-and-edited', '04-contact-created-and-edited',
        '04-profile-persisted', '05-rentals-search-results',
        '05-rental-booking-review', '05-rental-cancelled',
    ]
    scenarios = [
        'local authentication validates input, signs in, and signs out',
        'rider discovers a real ride, joins, and sends persisted chat',
        'rider finds an event and toggles real RSVP and bookmark state',
        'garage, safety contacts, and profile changes persist through real APIs',
        'rental place search, booking review, and cancellation use the real service',
    ]
    png = base64.b64decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=')

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.report = {
            'qa': {'checkpoints': [{'name': name, 'width': 390, 'height': 844}
                                   for name in self.checkpoints]},
            'native_scenarios': [{'description': name, 'status': 'passed'} for name in self.scenarios],
        }
        self.write_report()
        for name in self.checkpoints:
            (self.root / f'{name}.png').write_bytes(self.png)

    def tearDown(self):
        self.temporary.cleanup()

    def write_report(self):
        (self.root / 'report.json').write_text(json.dumps(self.report))

    def test_complete_run_returns_all_checkpoints_and_sorted_screenshots(self):
        evidence = native_evidence(self.root)
        self.assertEqual(evidence['checkpoints'], self.report['qa']['checkpoints'])
        self.assertEqual(evidence['screenshots'], sorted(f'{name}.png' for name in self.checkpoints))

    def test_missing_or_invalid_report_never_passes(self):
        path = self.root / 'report.json'
        path.unlink()
        with self.assertRaises(RuntimeError):
            native_evidence(self.root)
        for content in ('not json', '[]', '{"qa":null}', '{"qa":{}}'):
            with self.subTest(content=content):
                path.write_text(content)
                with self.assertRaises(RuntimeError):
                    native_evidence(self.root)

    def test_failed_skipped_or_incomplete_scenario_is_rejected_despite_all_pngs(self):
        for status in ('failed', 'skipped', 'incomplete', None):
            with self.subTest(status=status):
                self.report['native_scenarios'][2]['status'] = status
                self.write_report()
                with self.assertRaises(RuntimeError):
                    native_evidence(self.root)

    def test_missing_duplicate_and_unexpected_scenario_cannot_replace_required_flow(self):
        original = self.report['native_scenarios']
        alternatives = [original[:-1], original + [original[0]],
                        original[:-1] + [original[0]],
                        original[:-1] + [{'description': 'unrelated flow', 'status': 'passed'}]]
        for scenarios in alternatives:
            with self.subTest(scenarios=scenarios):
                self.report['native_scenarios'] = scenarios
                self.write_report()
                with self.assertRaises(RuntimeError):
                    native_evidence(self.root)

    def test_missing_duplicate_and_malformed_checkpoint_are_rejected(self):
        original = self.report['qa']['checkpoints']
        alternatives = [original[:-1], original + [original[0]],
                        original[:-1] + [original[0]], original[:-1] + [{}]]
        for checkpoints in alternatives:
            with self.subTest(checkpoints=checkpoints):
                self.report['qa']['checkpoints'] = checkpoints
                self.write_report()
                with self.assertRaises(RuntimeError):
                    native_evidence(self.root)

    def test_screenshot_name_mismatch_is_rejected_even_with_eleven_images(self):
        (self.root / '01-signed-out.png').rename(self.root / 'unexpected-screen.png')
        with self.assertRaises(RuntimeError):
            native_evidence(self.root)

    def test_missing_extra_or_non_png_screenshot_is_rejected(self):
        path = self.root / '01-signed-out.png'
        path.unlink()
        with self.assertRaises(RuntimeError):
            native_evidence(self.root)
        path.write_bytes(b'not a screenshot')
        with self.assertRaises(RuntimeError):
            native_evidence(self.root)
        path.write_bytes(self.png)
        (self.root / 'extra.png').write_bytes(self.png)
        with self.assertRaises(RuntimeError):
            native_evidence(self.root)

    def test_evidence_failure_is_recorded_in_json_and_junit(self):
        run = Run(self.root / 'run', 'device')
        self.report['native_scenarios'][0]['status'] = 'failed'
        self.write_report()
        with self.assertRaises(RuntimeError):
            run.check('native-evidence', lambda: native_evidence(self.root))
        saved = json.loads((run.output / 'summary.json').read_text())
        self.assertEqual(saved['stages'][0]['status'], 'failed')
        failure = ET.parse(run.output / 'junit.xml').find('.//failure')
        self.assertIsNotNone(failure)
        self.assertIn('incomplete checkpoint/screenshot evidence', failure.get('message'))


if __name__ == '__main__':
    unittest.main()
