"""Control-flow tests for service replacement; never invokes a Docker daemon."""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('device_backend', Path(__file__).with_name('local_device_backend.py'))
backend = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backend)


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
