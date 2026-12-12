"""Cover profile selection and simulator cleanup without requiring Xcode."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'mobile/tool'))
import ios_simulator as ios
import ios_simulator_fixture as fixture

TYPE = 'com.apple.CoreSimulator.SimDeviceType.iPhone-17'
RUNTIME = 'com.apple.CoreSimulator.SimRuntime.iOS-26-5'
INVENTORY = {
    'devicetypes': [{'name': 'iPhone 17', 'identifier': TYPE}],
    'runtimes': [{'identifier': RUNTIME, 'isAvailable': True}],
}


class SimulatorTests(unittest.TestCase):
    def test_fresh_sdk_bootstraps_before_reading_machine_output(self):
        initialized = False

        def run(*args, **kwargs):
            nonlocal initialized
            if args[0] == 'flutter':
                first_call = not initialized
                initialized = True
                if args == ('flutter', '--version', '--machine'):
                    version = json.dumps({'frameworkRevision': 'test-revision'})
                    return ('Bootstrapping SDK\n' if first_call else '') + version
                self.assertEqual(args, ('flutter', 'pub', 'get', '--enforce-lockfile'))
            if args[:2] == ('xcrun', 'simctl'):
                return json.dumps(INVENTORY)
            return ''

        with tempfile.TemporaryDirectory() as directory:
            report = Path(directory) / 'summary.json'
            with patch.object(sys, 'argv', ['ios_simulator.py', '--report', str(report)]), \
                    patch.object(ios.platform, 'system', return_value='Darwin'), \
                    patch.object(ios, 'command', side_effect=run), \
                    patch.object(ios, 'exercise') as exercise, \
                    patch.dict(ios.os.environ, {'PUB_CACHE': str(report.parent / 'no-cache')}):
                ios.main()
            self.assertEqual(json.loads(report.read_text())['flutter_revision'], 'test-revision')
            exercise.assert_called_once()

    def test_requires_exact_profile_and_runtime(self):
        self.assertEqual(ios.simulator_type(INVENTORY, *ios.PRIMARY), (TYPE, RUNTIME))
        for model, version in [('iPhone 17 Pro Max', '26.5'), ('iPhone 17', '26.2')]:
            with self.subTest(model=model, version=version), self.assertRaises(RuntimeError):
                ios.simulator_type(INVENTORY, model, version)
        unavailable = {**INVENTORY, 'runtimes': [{'identifier': RUNTIME, 'isAvailable': False}]}
        with self.assertRaises(RuntimeError):
            ios.simulator_type(unavailable, *ios.PRIMARY)

    def test_smoke_failure_records_native_success_and_deletes_owned_device(self):
        def run(*args, **kwargs):
            if args[:3] == ('xcrun', 'simctl', 'create'):
                return 'qa-udid\n'
            if args[:2] == ('flutter', 'test'):
                raise subprocess.CalledProcessError(1, args)

        result = {}
        with patch.object(ios, 'command', side_effect=run) as command, \
                patch.object(ios.subprocess, 'run') as shutdown, \
                self.assertRaises(subprocess.CalledProcessError):
            ios.exercise(INVENTORY, *ios.PRIMARY, result)
        self.assertEqual(result, {'native_tests': 'passed', 'flutter_smoke': 'failed',
                                  'appearance': 'light', 'text_size': 'large'})
        command.assert_any_call('flutter', 'test', '--no-pub', '--dart-define=RIDERSYNC_IOS_QA=true',
                                '-d', 'qa-udid', 'integration_test/ios_smoke_test.dart')
        shutdown.assert_called_once_with(['xcrun', 'simctl', 'shutdown', 'qa-udid'],
                                         cwd=ios.MOBILE, check=False, timeout=60)
        command.assert_called_with('xcrun', 'simctl', 'delete', 'qa-udid', timeout=60)


class SimulatorBackendTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name)
        self.file = self.temp / 'backend-manifest.json'
        run = 'a123456789'
        self.origin = 'http://127.0.0.1:19001'
        self.base = self.origin + '/api/v1'
        self.prefix = 'rs-mobile-device-12345678'
        self.manifest = {
            'backend_success': True, 'stack_prefix': self.prefix, 'api_base_url': self.base,
            'run_id': run, 'dart_defines': {
                'API_BASE_URL': self.base, 'QA_ALLOW_LOCAL_TESTS': 'true', 'QA_RUN_ID': run,
                'QA_RENTAL_LISTING_ID': '123', 'QA_EMAIL': f'qa-{run}-rider@mobile.test',
                'QA_PASSWORD': 'synthetic-rider', 'QA_OWNER_EMAIL': f'qa-{run}-owner@mobile.test',
                'QA_OWNER_PASSWORD': 'synthetic-owner',
            },
        }
        self.state = {'urls': {'gateway': self.origin}, 'prefix': self.prefix}

    def load(self):
        self.file.write_text(json.dumps(self.manifest))
        with patch.object(fixture.backend_smoke.local, 'load', return_value=self.state):
            return fixture.load(self.file)

    def test_guard_precedes_private_handoff_and_embedded_defines_exclude_credentials(self):
        with patch.object(fixture.backend_smoke.Smoke, 'guard') as guard:
            controls, logins = self.load()
        guard.assert_called_once()
        self.assertEqual(controls['API_BASE_URL'], self.base)
        with self.assertRaisesRegex(RuntimeError, 'simulated failure'):
            with fixture.definition_file((controls, logins), self.temp) as definitions:
                encoded = definitions.read_text()
                file = self.temp / json.loads(encoded)['QA_IOS_LOGIN_FILE']
                self.assertEqual(file.stat().st_mode & 0o777, 0o600)
                self.assertEqual(definitions.stat().st_mode & 0o777, 0o600)
                self.assertEqual(json.loads(file.read_text()), logins)
                for secret in logins.values():
                    self.assertNotIn(secret, encoded)
                raise RuntimeError('simulated failure')
        self.assertFalse(definitions.exists())
        self.assertFalse(file.exists())

    def test_rejects_bad_or_stale_sources_before_reading_container_credentials(self):
        with patch.object(fixture.backend_smoke.Smoke, 'guard') as guard:
            for base in ('https://api.ridersync.io/api/v1', 'http://127.0.0.1:8001/api/v1',
                         'http://127.0.0.1:19001/user-data'):
                with self.subTest(base=base):
                    self.manifest['api_base_url'] = self.manifest['dart_defines']['API_BASE_URL'] = base
                    with self.assertRaises((ValueError, fixture.backend_smoke.ContractError)):
                        self.load()
            self.manifest['api_base_url'] = self.manifest['dart_defines']['API_BASE_URL'] = self.base
            self.state['prefix'] = 'previous-stack'
            with self.assertRaises(ValueError):
                self.load()
            self.manifest['backend_success'] = False
            with self.assertRaises(ValueError):
                self.load()
            guard.assert_not_called()

    def test_runs_existing_journeys_without_credential_values_in_process_arguments(self):
        with patch.object(fixture.backend_smoke.Smoke, 'guard'):
            validated = self.load()
        (self.temp / 'Documents').mkdir()

        def run(*args, **kwargs):
            if args[:3] == ('xcrun', 'simctl', 'create'):
                return 'qa-udid'
            if args[:3] == ('xcrun', 'simctl', 'get_app_container'):
                self.assertEqual(args[3:], ('qa-udid', 'io.ridersync.mobile.qa', 'data'))
                return str(self.temp)
            if args[-1] == 'integration_test/app_flows_test.dart':
                self.assertTrue(kwargs['private'])
                self.assertIn('--no-uninstall', args)
                self.assertTrue(any(field.startswith('--dart-define-from-file=') for field in args))
                for value in validated[1].values():
                    self.assertNotIn(value, str(args))

        result = {}
        with patch.object(ios, 'command', side_effect=run), patch.object(ios.subprocess, 'run'):
            ios.exercise(INVENTORY, *ios.PRIMARY, result, validated)
        self.assertEqual(result, dict(native_tests='passed', flutter_smoke='passed', backend_journeys='passed',
                                      appearance='light', text_size='large'))
