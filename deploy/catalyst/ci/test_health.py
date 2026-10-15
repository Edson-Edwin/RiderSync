import importlib.util
import io
import unittest
from pathlib import Path
from unittest.mock import Mock

spec = importlib.util.spec_from_file_location('health', Path(__file__).with_name('check-health.py'))
health = importlib.util.module_from_spec(spec)
spec.loader.exec_module(health)


def response(body):
    stream = io.BytesIO(body)
    stream.status = 200
    return stream


class HealthTests(unittest.TestCase):
    def test_live_and_ready(self):
        opener = Mock()
        opener.open.side_effect = [response(b'{"status":"UP","service":"gps-service"}'), response(b'{"status":"UP"}')]
        self.assertTrue(health.healthy(opener, 'https://gps.example'))
        self.assertEqual(opener.open.call_count, 2)

    def test_wrong_service_and_redis_down(self):
        for bodies in [
            [b'{"status":"UP","service":"other"}'],
            [b'{"status":"UP","service":"gps-service"}', b'{"status":"DOWN"}']
        ]:
            opener = Mock()
            opener.open.side_effect = [response(body) for body in bodies]
            self.assertFalse(health.healthy(opener, 'https://gps.example'))

    def test_login_html_is_not_health(self):
        opener = Mock()
        opener.open.return_value = response(b'<html>Sign in</html>')
        with self.assertRaises(ValueError):
            health.healthy(opener, 'https://gps.example')

    def test_redirect_is_not_followed(self):
        self.assertIsNone(health.NoRedirect().redirect_request(None, None, 302, '', {}, 'https://login.example'))
