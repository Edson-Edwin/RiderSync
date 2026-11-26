import re
import unittest
from pathlib import Path
from urllib.parse import urlparse

import yaml

ROOT = Path(__file__).resolve().parents[2]


class LocalTopologyTests(unittest.TestCase):
    def setUp(self):
        self.services = yaml.safe_load((ROOT / 'docker-compose.yml').read_text())['services']

    def test_gateway_can_start_with_only_its_declared_dependencies(self):
        config = (ROOT / 'gateway/nginx.conf').read_text()
        upstreams = set(re.findall(r'^\s*server ([\w-]+):\d+;', config, re.M))
        self.assertGreater(len(upstreams), 5)
        self.assertLessEqual(upstreams, set(self.services['gateway']['depends_on']))

    def test_account_deletion_sees_all_service_owned_schemas(self):
        for svc, key in [('auth', 'SPRING_DATASOURCE_URL'), ('ride', 'SPRING_DATASOURCE_URL'),
                         ('rental', 'SPRING_DATASOURCE_URL'), ('chat', 'DB_URL'), ('event', 'DB_URL')]:
            environment = self.services[svc + '-service']['environment']
            self.assertIn('postgres:5432/${POSTGRES_DB:-roadsync_db}', environment[key], svc)
        self.assertEqual(self.services['event-service']['environment']['DB_SCHEMA'], 'events_schema')
        self.assertEqual(self.services['rental-service']['environment']['SPRING_FLYWAY_DEFAULT_SCHEMA'], 'rental_schema')

    def test_public_routing_defaults_use_tls(self):
        env = self.services['routing-service']['environment']
        for key in ('OSRM_BASE_URL', 'PHOTON_BASE_URL'):
            self.assertEqual(urlparse(env[key].split(':-')[1].rstrip('}')).scheme, 'https')
