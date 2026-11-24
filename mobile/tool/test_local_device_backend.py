"""Backend lifecycle and log privacy tests; never invokes a Docker daemon."""
import copy
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('device_backend', Path(__file__).with_name('local_device_backend.py'))
backend = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backend)


class SeedLogPrivacyTest(unittest.TestCase):
    def test_seed_reports_ids_without_disclosing_saved_credentials(self):
        state = {'urls': {'gateway': 'http://local.invalid'}}
        output = io.StringIO()
        next_id = 0

        def api(base, path, data=None, *args, **kwargs):
            nonlocal next_id
            if path == '/api/v1/auth/verify-otp':
                return {'access_token': 'private-access-token',
                        'refresh_token': 'private-refresh-token',
                        'user': {'id': data['email'].split('@')[0] + '-id'}}
            if path.endswith(('/motorcycles', '/emergency-contacts')):
                return [{'id': 'existing'}]
            next_id += 1
            return {'id': f'resource-{next_id}'}

        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / 'state.json'
            with patch.object(backend, 'RUNTIME', Path(directory)), \
                    patch.object(backend, 'STATE', manifest), \
                    patch.object(backend, 'request', return_value=(201, {})), \
                    patch.object(backend, 'otp', return_value='654321'), \
                    patch.object(backend, 'ok', side_effect=api), \
                    patch.object(backend, 'seed_rentals') as rentals, \
                    contextlib.redirect_stdout(output):
                backend.seed(state)
            saved = json.loads(manifest.read_text())
            self.assertEqual(saved['seed']['accounts']['rider']['password'], backend.PASSWORD)
            self.assertEqual(manifest.stat().st_mode & 0o777, 0o600)
        report = json.loads(output.getvalue())
        self.assertEqual(report['accounts']['rider'], {'email': 'rider@mobile.test', 'user_id': 'rider-id'})
        self.assertEqual(report['ride_id'], state['seed']['ride_id'])
        self.assertEqual(len(report['event_ids']), 2)
        for secret in (backend.PASSWORD, 'private-access-token', 'private-refresh-token', '654321'):
            self.assertNotIn(secret, output.getvalue())
        rentals.assert_called_once_with(state)

    def test_summary_excludes_unknown_private_fields_and_signed_media_urls(self):
        state = {'seed': {'accounts': {'rider': {'email': 'rider@mobile.test',
                 'user_id': 'rider-id', 'password': 'secret-password',
                 'access_token': 'secret-access', 'session': {'refresh_token': 'secret-refresh'}}},
                 'new_private_field': 'secret-seed'},
                 'rentals': {'agency_id': 'agency-id', 'listing_ids': ['listing-id'],
                 'pending_booking_id': 'pending-id', 'completed_booking_id': 'completed-id',
                 'owner_lifecycle_verified': True, 'access_token': 'secret-rental',
                 'image_url': 'https://example.invalid/image?token=secret-media'}}
        before = copy.deepcopy(state)
        report = backend.public_fixture_summary(state)
        self.assertEqual(report['rentals'], {'agency_id': 'agency-id', 'listing_ids': ['listing-id'],
                         'pending_booking_id': 'pending-id', 'completed_booking_id': 'completed-id',
                         'owner_lifecycle_verified': True})
        self.assertNotIn('secret', json.dumps(report))
        self.assertEqual(state, before)

    def test_reused_up_checks_health_without_dumping_private_state(self):
        state = {'prefix': 'local-test-run', 'seed': {'accounts': {'rider': {'password': 'secret-password'}}}}
        output = io.StringIO()
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / 'state.json'
            manifest.write_text(json.dumps(state))
            with patch.object(backend, 'STATE', manifest), patch.object(backend, 'health') as health, \
                    patch.object(backend, 'seed') as seed, contextlib.redirect_stdout(output):
                backend.up(18001)
        health.assert_called_once_with(state)
        seed.assert_not_called()
        self.assertIn('local-test-run', output.getvalue())
        self.assertNotIn('secret-password', output.getvalue())


class RefreshTest(unittest.TestCase):
    def setUp(self):
        self.prefix = 'rs-mobile-device-1234abcd'
        self.state = {'prefix': self.prefix, 'urls': {'events': 'http://127.0.0.1:33000'},
                      'seed': {'ride_id': 'retained-ride', 'accounts': {'rider': 'retained'}}}
        self.original = {'Config': {'Image': backend.IMAGES['events'],
                         'Labels': {backend.LABEL: self.prefix}, 'Env': ['PORT=8080', 'JWT_SECRET=local-only']},
                         'Image': 'sha256:previous-image', 'Mounts': [],
                         'NetworkSettings': {'Networks': {self.prefix: {'IPAddress': '172.28.0.7'}},
                             'Ports': {'8080/tcp': [{'HostIp': '127.0.0.1', 'HostPort': '33000'}], '8090/tcp': None}},
                         'HostConfig': {'PortBindings': {'8080/tcp': [{'HostIp': '127.0.0.1', 'HostPort': ''}]}}}
        self.calls = []
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.runtime = patch.object(backend, 'RUNTIME', Path(self.directory.name))
        self.runtime.start()
        self.addCleanup(self.runtime.stop)

    def docker(self, *args):
        self.calls.append(args)
        if args[0] == 'inspect': return json.dumps([self.original])
        if args[:2] == ('network', 'inspect'): return json.dumps([{'Labels': {backend.LABEL: self.prefix}}])
        if args[0] == 'ps': return 'replacement-container'
        return 'ok'

    def test_preserves_connection_and_seed(self):
        before = copy.deepcopy(self.state)
        with patch.object(backend, 'docker', self.docker), patch.object(backend, 'wait_for') as healthy:
            backend.refresh(self.state, 'events')
        run = next(args for args in self.calls if args[0] == 'run')
        self.assertEqual(run[-1], backend.IMAGES['events'])
        self.assertIn('127.0.0.1:33000:8080', run)
        self.assertIn('172.28.0.7', run)
        self.assertIn('JWT_SECRET=local-only', run)
        self.assertEqual(run[run.index('--cpus') + 1], '1')
        self.assertEqual(run[run.index('--memory') + 1], '384m')
        self.assertEqual(run[run.index('--memory-swap') + 1], '384m')
        self.assertEqual(self.state, before)
        healthy.assert_called_once_with(self.state, 'events', '/health/ready')
        self.assertFalse(any('db' in args or 'redis' in args for args in self.calls))

    def test_refuses_non_application_service(self):
        with patch.object(backend, 'docker') as docker:
            with self.assertRaisesRegex(RuntimeError, 'Refresh accepts only'):
                backend.refresh(self.state, 'db')
        docker.assert_not_called()

    def test_refuses_foreign_container_before_stopping(self):
        self.original['Config']['Labels'][backend.LABEL] = 'another-run'
        with patch.object(backend, 'docker', self.docker):
            with self.assertRaisesRegex(RuntimeError, 'does not belong'):
                backend.refresh(self.state, 'events')
        self.assertEqual([args[0] for args in self.calls], ['inspect'])

    def test_refuses_non_loopback_port(self):
        self.original['NetworkSettings']['Ports']['8080/tcp'][0]['HostIp'] = '0.0.0.0'
        with patch.object(backend, 'docker', self.docker):
            with self.assertRaisesRegex(RuntimeError, 'loopback-only'):
                backend.refresh(self.state, 'events')
        self.assertNotIn('stop', [args[0] for args in self.calls])

    def test_unhealthy_replacement_restores_original_image(self):
        with patch.object(backend, 'docker', self.docker), patch.object(backend, 'wait_for', side_effect=[RuntimeError('unhealthy'), None]):
            with self.assertRaisesRegex(RuntimeError, 'previous image restored'):
                backend.refresh(self.state, 'events')
        runs = [args for args in self.calls if args[0] == 'run']
        self.assertEqual([args[-1] for args in runs], [backend.IMAGES['events'], self.original['Image']])
        self.assertTrue(all('172.28.0.7' in args and '127.0.0.1:33000:8080' in args for args in runs))
        self.assertIn(('rm', '-f', 'replacement-container'), self.calls)


if __name__ == '__main__':
    unittest.main()
