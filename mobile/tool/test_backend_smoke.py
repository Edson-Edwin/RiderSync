"""Safety/report regressions; no Docker, backend, or SDK execution."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import backend_smoke as qa


class BackendSmokeTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.report = Path(self.directory.name) / 'backend.json'
        self.state = {'prefix': 'rs-mobile-device-1234abcd',
                      'urls': {name: f'http://127.0.0.1:{18001 + index}'
                               for index, name in enumerate(['gateway', 'fixture', *qa.local.SERVICES])}}
        self.runner = qa.Smoke(self.state, self.report)

    def test_rejects_remote_or_ambiguous_origins(self):
        for origin in ['https://example.com', 'http://127.0.0.1:8001', 'http://127.0.0.1.example.com:18001',
                       'http://user:pass@127.0.0.1:18001', 'http://127.0.0.1:18001/path',
                       'http://127.0.0.1:18001?url=elsewhere', 'http://localhost:18001']:
            with self.subTest(origin=origin), self.assertRaises(qa.ContractError):
                qa.loopback_origin(origin)
        self.assertEqual(qa.loopback_origin('http://127.0.0.1:18001/'), 'http://127.0.0.1:18001')

    def test_guard_rejects_remote_gateway_before_docker_or_http(self):
        self.state['urls']['gateway'] = 'https://example.com'
        with patch.object(qa.local, 'docker') as docker, patch.object(qa, 'transport') as transport:
            self.assertFalse(self.runner.case('guard', self.runner.guard))
        docker.assert_not_called()
        transport.assert_not_called()

    def test_foreign_container_label_blocks_before_http(self):
        info = [{'Config': {'Labels': {qa.local.LABEL: 'another-run'}}}]
        with patch.object(qa.local, 'docker', return_value=json.dumps(info)), patch.object(qa, 'transport') as transport:
            self.assertFalse(self.runner.case('guard', self.runner.guard))
        transport.assert_not_called()
        self.assertIsNone(self.runner.base)

    def test_guard_rejects_state_url_pointing_at_another_local_port(self):
        info = [{'Config': {'Labels': {qa.local.LABEL: self.state['prefix']}},
                 'State': {'Running': True},
                 'NetworkSettings': {'Networks': {self.state['prefix']: {}},
                                     'Ports': {'8080/tcp': [{'HostIp': '127.0.0.1', 'HostPort': '19001'}]}}}]
        with patch.object(qa.local, 'docker', return_value=json.dumps(info)), patch.object(qa, 'transport') as transport:
            self.assertFalse(self.runner.case('guard', self.runner.guard))
        transport.assert_not_called()
        self.assertIsNone(self.runner.base)

    def test_api_mutations_require_guard_success(self):
        with patch.object(qa, 'transport') as transport, self.assertRaises(qa.ContractError):
            self.runner.call('POST', '/api/v1/auth/register', body={'email': 'not-created@mobile.test'})
        transport.assert_not_called()

    def test_reports_failures_without_tokens_and_writes_native_manifest(self):
        self.runner.base = 'http://127.0.0.1:18001'
        self.runner.secret = 'private-jwt-secret'
        self.runner.sessions['rider'] = {'access_token': 'private-access-token', 'refresh_token': 'private-refresh-token'}
        self.runner.report['manifest']['accounts'] = {
            'rider': {'email': 'qa-rider@mobile.test', 'password': 'QaMobile123!'},
            'owner': {'email': 'qa-owner@mobile.test', 'password': 'QaMobile123!'}}
        self.runner.resources['rental_listing_id'] = 'native-listing'
        with patch.object(qa, 'transport', return_value=(503, {'access_token': 'private-access-token'})):
            self.assertFalse(self.runner.case('fails', lambda: self.runner.call('GET', '/api/v1/users/me', 'rider')))
        report = self.report.read_text()
        self.assertNotIn('private-access-token', report)
        self.assertNotIn('private-refresh-token', report)
        self.assertNotIn('private-jwt-secret', report)
        body = json.loads(report)
        self.assertEqual(body['summary']['failed'], 1)
        self.assertEqual(body['cases'][0]['http'][0]['status'], 503)
        manifest = json.loads((self.report.parent / 'backend-manifest.json').read_text())
        self.assertEqual(manifest['dart_defines']['QA_RENTAL_LISTING_ID'], 'native-listing')
        self.assertEqual(manifest['dart_defines']['QA_EMAIL'], 'qa-rider@mobile.test')
        self.assertEqual(manifest['dart_defines']['QA_OWNER_EMAIL'], 'qa-owner@mobile.test')
        self.assertEqual(manifest['dart_defines']['QA_RUN_ID'], self.runner.run_id)
        self.assertEqual(self.report.stat().st_mode & 0o777, 0o600)

    def test_missing_prerequisite_is_blocked_and_does_not_run(self):
        with patch.object(qa, 'transport') as transport:
            self.assertFalse(self.runner.case('dependent', lambda: self.fail('must not run'), ['owner']))
        transport.assert_not_called()
        self.assertEqual(self.runner.report['summary']['blocked'], 1)

    def test_cli_failure_is_nonzero_with_report_even_without_launcher_state(self):
        with patch.object(qa.local, 'load', side_effect=RuntimeError('No stack')), patch.object(qa.local, 'docker') as docker:
            self.assertEqual(qa.main(['--report', str(self.report)]), 1)
        docker.assert_not_called()
        self.assertTrue(self.report.exists())
        self.assertEqual(json.loads(self.report.read_text())['summary']['failed'], 1)

    def test_public_report_redacts_credentials_but_private_native_manifest_retains_them(self):
        password = 'UniqueDisposable123!'
        manifest_path = self.report.parent / 'backend-manifest.json'
        manifest_path.write_text('{}')
        manifest_path.chmod(0o644)
        self.runner.report['manifest']['accounts']['rider'] = {
            'email': 'qa-fresh@mobile.test', 'password': password}
        self.runner.case('evidence', lambda: {'detail': 'Attempt with ' + password})
        published = self.report.read_text()
        self.assertNotIn(password, published)
        self.assertIn('<redacted>', published)
        self.assertEqual(json.loads(published)['manifest']['accounts']['rider']['email'], 'qa-fresh@mobile.test')
        manifest_path = self.report.parent / 'backend-manifest.json'
        private = json.loads(manifest_path.read_text())
        self.assertEqual(private['accounts']['rider']['password'], password)
        self.assertEqual(private['dart_defines']['QA_PASSWORD'], password)
        self.assertEqual(manifest_path.stat().st_mode & 0o777, 0o600)

    def test_media_upload_resolves_relative_url_before_profile_update(self):
        self.runner.base = 'http://127.0.0.1:18001'
        relative = '/api/v1/media/files/qa-logo.png'
        absolute = self.runner.base + relative
        image = b'local-image-fixture'
        updates = []

        def call(method, path, actor=None, body=None, **kwargs):
            if path == '/api/v1/media/upload':
                return {'url': relative} if actor else None
            if path == relative:
                return b're-encoded-image'
            if method == 'PATCH':
                updates.append(body)
                return {}
            if path == '/api/v1/users/me':
                return {'avatar_url': absolute}
            self.fail('Unexpected API call')

        with patch.object(self.runner, 'call', side_effect=call), patch.object(Path, 'read_bytes', return_value=image), \
                patch.object(qa, 'png_signature', return_value=b'2x3:same-pixels') as signature:
            evidence = self.runner.media()
            self.assertEqual([entry.args[1] for entry in signature.call_args_list], [image, b're-encoded-image'])
            signature.side_effect = [b'2x3:source', b'2x3:different']
            with self.assertRaisesRegex(qa.ContractError, 'dimensions or pixels'):
                self.runner.media()
        self.assertEqual(updates, [{'avatar_url': absolute}])
        self.assertEqual(evidence['url'], relative)
        self.assertEqual(self.runner.resources['media_url'], relative)

    def test_redirects_are_not_followed(self):
        self.assertIsNone(qa.NoRedirect().redirect_request(None, None, 302, '', {}, 'https://example.com'))


if __name__ == '__main__':
    unittest.main()
