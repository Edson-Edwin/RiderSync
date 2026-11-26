#!/usr/bin/env python3
"""Validate cross-provider deployment wiring before creating cloud resources."""
from pathlib import Path
import json
import yaml
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[2]


def validate_example(text):
    """Check the committed worksheet without ever printing credential values."""
    values = {}
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        key, separator, value = line.partition('=')
        assert separator and key not in values, 'Invalid or duplicate worksheet key'
        values[key] = value
    for key in ('SPRING_DATASOURCE_PASSWORD', 'REDIS_PASSWORD', 'KAFKA_USERNAME',
                'KAFKA_PASSWORD', 'KAFKA_CA_PEM', 'BREVO_API_KEY', 'EMAIL_FROM', 'ROUTING_API_KEY'):
        assert key in values and values[key] == '', f'{key}: example must remain blank'
    for key in ('SPRING_DATASOURCE_URL', 'DB_URL'):
        url = urlsplit(values[key].removeprefix('jdbc:'))
        query = parse_qs(url.query)
        assert url.hostname == 'your_pg_host', f'{key}: use placeholder hostname'
        assert query.get('sslmode') == ['verify-full'], f'{key}: require verified TLS'
        assert query.get('sslrootcert') == ['/etc/secrets/postgres-ca.pem'], f'{key}: wrong CA path'
        if key == 'DB_URL':
            assert url.password == 'URL_ENCODED_PASSWORD', 'DB_URL: use placeholder password'
        else:
            assert url.username is None, 'JDBC URL must use separate credentials'
    redis = urlsplit(values['REDIS_URL'])
    assert redis.scheme == 'rediss' and redis.hostname == 'your_valkey_host'
    assert redis.password == 'URL_ENCODED_PASSWORD' and redis.path == '/0'
    assert values['REDIS_HOST'] == 'YOUR_VALKEY_HOST'
    assert values['REDIS_PORT'] == 'YOUR_VALKEY_PORT'
    assert values['KAFKA_BOOTSTRAP_SERVERS'] == 'YOUR_KAFKA_HOST:YOUR_SASL_PORT'
    assert values['KAFKA_SECURITY_PROTOCOL'] == 'SASL_SSL'
    assert values['KAFKA_SASL_MECHANISM'] == 'SCRAM-SHA-256'
    assert values['REDIS_SSL'] == 'true' and values['TELEMETRY_MODE'] == 'redis'
    assert values['EMAIL_DELIVERY_MODE'] == 'direct'
    assert values['SPRING_PROFILES_ACTIVE'] == 'render'
    assert values['SPRING_JPA_HIBERNATE_DDL_AUTO'] == 'validate'
    assert values['MIGRATIONS_ENABLED'] == values['SPRING_FLYWAY_ENABLED'] == 'false'
    return values


worksheet = validate_example((ROOT / '.env.hybrid.example').read_text())
expected = {'auth', 'rides', 'rentals', 'events', 'chat', 'realtime'}
for file, plan in [('render.hybrid.yaml', 'free'), ('render.hybrid.production.yaml', '0.5c-512mb')]:
    services = yaml.safe_load((ROOT / file).read_text())['services']
    names = {s['name'] for s in services}
    assert names == {'ridersync-'+name for name in expected}, f'{file}: wrong service inventory'
    assert len(services) == len(names), f'{file}: duplicate service'
    by_name = {s['name']: {e['key']: e for e in s['envVars']} for s in services}
    for service in services:
        assert service['plan'] == plan and service['numInstances'] == 1
        assert service['autoDeployTrigger'] == 'checksPass'
        assert (ROOT / service['dockerfilePath']).is_file()
        assert (ROOT / service['dockerContext']).is_dir()
        env = by_name[service['name']]
        assert len(env) == len(service['envVars']), f'{file}: duplicate variable'
        assert service['healthCheckPath'].startswith('/health')
        for key, entry in env.items():
            if entry.get('sync') is False:
                assert key in worksheet, f'{file}: missing worksheet key {key}'
            if 'fromService' in entry:
                ref = entry['fromService']
                assert ref['name'] in names, f'{file}: dangling service ref'
                assert ref['envVarKey'] == 'RENDER_EXTERNAL_URL' or ref['envVarKey'] in by_name[ref['name']]
        assert 'JWT_SECRET' not in env
        if service['name'] == 'ridersync-auth':
            assert all(env[key].get('sync') is False for key in ('JWT_SIGNING_PRIVATE_KEY','JWT_VERIFICATION_KEYS','MFA_ENCRYPTION_KEY','SOS_SIGNING_KEY'))
        else:
            assert not {'JWT_SIGNING_PRIVATE_KEY','MFA_ENCRYPTION_KEY','SOS_SIGNING_KEY'} & env.keys()
            if service['name'] not in {'ridersync-rides', 'ridersync-rentals'}:
                assert env['JWT_VERIFICATION_KEYS']['fromService']['envVarKey'] == 'JWT_VERIFICATION_KEYS'
    assert by_name['ridersync-auth']['EMAIL_DELIVERY_MODE']['value'] == 'direct'
    assert by_name['ridersync-realtime']['TELEMETRY_MODE']['value'] == 'redis'
    assert not any(k.startswith('KAFKA_') for k in by_name['ridersync-realtime'])
    assert by_name['ridersync-events']['APP_ENV']['value'] == 'production'
    assert by_name['ridersync-rides']['SPRING_JPA_HIBERNATE_DDL_AUTO']['value'] == 'validate'

for file in ('render.yaml', 'render.production.yaml', 'render.hybrid.yaml', 'render.hybrid.production.yaml'):
    services = yaml.safe_load((ROOT / file).read_text())['services']
    by_name = {s['name']: {e['key']: e for e in s['envVars']} for s in services}
    for service in ('auth', 'rides', 'rentals'):
        env = by_name['ridersync-' + service]
        for key in ('SPRING_DATASOURCE_USERNAME', 'SPRING_DATASOURCE_PASSWORD'):
            assert env[key] == {'key': key, 'sync': False}, f'{file}: {service} needs its own DB login'
        assert env['SPRING_FLYWAY_ENABLED']['value'] == 'false'
    for service in ('chat', 'events'):
        if 'ridersync-' + service not in by_name:
            continue
        env = by_name['ridersync-' + service]
        assert env['DB_URL'] == {'key': 'DB_URL', 'sync': False}
        assert env['MIGRATIONS_ENABLED']['value'] == 'false'

topics = json.loads((ROOT/'deploy/aiven/topics.json').read_text())['topics']
assert len(topics) == len(set(topics)) == 5
assert 'ride-telemetry' not in topics
catalyst = (ROOT/'deploy/catalyst/.env.example').read_text()
assert 'TELEMETRY_MODE=redis' in catalyst and 'APP_ENV=production' in catalyst
assert not any(line.startswith(('KAFKA_', 'DB_URL=')) for line in catalyst.splitlines())
print('PASS: six Render services, separate database logins, five Kafka topics, HTTP-only Catalyst GPS')
print('PASS: hybrid worksheet covers manual inputs, uses verified TLS and contains placeholder credentials')
