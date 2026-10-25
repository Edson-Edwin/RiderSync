import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
import urllib.error


SCRIPT = Path(__file__).resolve().parents[1] / 'warmup_services.py'
spec = importlib.util.spec_from_file_location('warmup_services', SCRIPT)
warmup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(warmup)
SERVICE = {'url': 'https://auth.example/health', 'statuses': ['UP']}


def response(body, status=200):
    result = io.BytesIO(body)
    result.status = status
    return result


class WarmupTests(unittest.TestCase):
    def test_current_services_and_readiness_paths(self):
        services = warmup.load_services(warmup.DEFAULT_CONFIG)
        self.assertEqual(set(services), {'auth', 'rides', 'rentals', 'events', 'chat', 'realtime', 'gps'})
        self.assertEqual(services['events']['statuses'], ['ready'])
        self.assertTrue(services['chat']['url'].endswith('/health/ready'))

    def test_reject_nonhealth_urls_credentials_redirect_queries_and_empty_config(self):
        for url in ['https://auth.example/api/v1/rides', 'https://u:p@auth.example/health',
                    'https://auth.example/health?token=secret', 'http://auth.example/health',
                    'file:///health', 'https://auth.example/health#x']:
            with self.subTest(url=url), tempfile.TemporaryDirectory() as directory:
                config = Path(directory) / 'config.json'
                config.write_text(json.dumps({'auth': {**SERVICE, 'url': url}}))
                with self.assertRaises(ValueError):
                    warmup.load_services(config)
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / 'config.json'
            config.write_text('{}')
            with self.assertRaises(ValueError):
                warmup.load_services(config)

    @patch.object(warmup.urllib.request, 'build_opener')
    def test_get_is_anonymous_uncached_and_status_aware(self, build):
        build.return_value.open.return_value = response(b'{"status":"UP"}')
        self.assertTrue(warmup.probe(SERVICE, 3)[0])
        req = build.return_value.open.call_args.args[0]
        self.assertEqual(req.method, 'GET')
        self.assertIsNone(req.data)
        self.assertNotIn('Authorization', req.headers)
        self.assertIn('?warmup=', req.full_url)
        self.assertEqual(req.get_header('Cache-control'), 'no-cache, no-store')
        build.return_value.open.return_value = response(b'{"status":"ready"}')
        self.assertTrue(warmup.probe({'url': SERVICE['url'], 'statuses': ['ready']}, 3)[0])

    @patch.object(warmup.urllib.request, 'build_opener')
    def test_html_loading_pages_errors_and_down_status_are_not_ready(self, build):
        for body, status in [(b'<html>Starting up</html>', 200), (b'{"status":"DOWN"}', 200),
                             (b'[]', 200), (b'{"status":"UP"}', 503),
                             (b'{"status":true}', 200), (b'x' * (warmup.MAX_BODY + 1), 200)]:
            with self.subTest(body=body[:30], status=status):
                build.return_value.open.return_value = response(body, status)
                self.assertFalse(warmup.probe(SERVICE, 3)[0])

    @patch.object(warmup.urllib.request, 'build_opener')
    def test_network_and_http_failures_are_reported_without_provider_bodies(self, build):
        for error in [TimeoutError('sensitive provider detail'),
                      urllib.error.URLError('private URL'),
                      urllib.error.HTTPError(SERVICE['url'], 503, 'unavailable', {}, None)]:
            build.return_value.open.side_effect = error
            healthy, detail = warmup.probe(SERVICE, 3)
            self.assertFalse(healthy)
            self.assertNotIn('sensitive', detail)
            self.assertNotIn('private', detail)

    def test_redirect_is_never_followed(self):
        self.assertIsNone(warmup.NoRedirect().redirect_request(None, None, 302, '', {}, 'https://login.example'))

    @patch.object(warmup, 'probe')
    def test_one_failed_service_fails_complete_round(self, probe):
        probe.side_effect = [(True, '0.1s'), (False, 'HTTP 503')]
        self.assertFalse(warmup.check_all({'auth': SERVICE, 'rides': SERVICE}, 1))

    @patch.object(warmup, 'check_all', side_effect=[False, True])
    @patch.object(warmup.time, 'sleep')
    def test_cold_start_retries_before_starting_window(self, sleep, check):
        self.assertTrue(warmup.warm_up({'auth': SERVICE}, 300, 20))
        self.assertEqual(check.call_count, 2)
        sleep.assert_called_once()

    @patch.object(warmup.time, 'monotonic', side_effect=[0, 0, 0, 301, 301])
    @patch.object(warmup, 'check_all', return_value=False)
    def test_startup_failure_is_bounded(self, check, clock):
        self.assertFalse(warmup.warm_up({'auth': SERVICE}, 300, 20))
        check.assert_called_once()

    @patch.object(warmup.time, 'monotonic', side_effect=[0, 0, 120, 120, 130, 130, 900])
    @patch.object(warmup.time, 'sleep')
    @patch.object(warmup, 'check_all', side_effect=[False, True])
    def test_window_stops_after_15_minutes_and_recovers_quickly(self, check, sleep, clock):
        self.assertEqual(warmup.keep_warm({'auth': SERVICE}, 15, 120, 20), 1)
        self.assertEqual([c.args[0] for c in sleep.call_args_list], [120, 10, 120])
        self.assertEqual(check.call_count, 2)

    @patch.object(warmup, 'keep_warm', return_value=0)
    @patch.object(warmup, 'warm_up', return_value=True)
    def test_default_timer_starts_after_warmup_and_check_only_has_no_timer(self, wake, keep):
        self.assertEqual(warmup.main([]), 0)
        self.assertEqual(keep.call_args.args[1:], (15, 120, 20))
        keep.reset_mock()
        self.assertEqual(warmup.main(['--check-only']), 0)
        keep.assert_not_called()

    @patch.object(warmup, 'keep_warm')
    @patch.object(warmup, 'warm_up', return_value=False)
    def test_never_claim_ready_or_enter_window_when_warmup_fails(self, wake, keep):
        self.assertEqual(warmup.main([]), 1)
        keep.assert_not_called()

    @patch.object(warmup, 'warm_up', side_effect=KeyboardInterrupt)
    def test_ctrl_c_is_clean_exit(self, wake):
        self.assertEqual(warmup.main([]), 130)

    def test_bad_timing_arguments_fail_before_network_requests(self):
        with patch.object(warmup, 'warm_up') as wake, patch('sys.stderr', new_callable=io.StringIO):
            for args in [['--minutes', '0'], ['--interval', '901'], ['--request-timeout', 'nan'],
                         ['--startup-timeout', '-1'], ['--minutes', 'inf']]:
                with self.subTest(args=args), self.assertRaises(SystemExit) as error:
                    warmup.main(args)
                self.assertEqual(error.exception.code, 2)
            wake.assert_not_called()


if __name__ == '__main__':
    unittest.main()
