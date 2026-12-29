#!/usr/bin/env python3
"""Validate cross-provider deployment wiring before creating cloud resources."""
from pathlib import Path
import json
import runpy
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
        assert service['plan'] == plan and service['numInstances'] == (1 if plan == 'free' else 2)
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
        if service['name'] != 'ridersync-auth':
            assert env['JWT_SECRET']['fromService']['name'] == 'ridersync-auth'
    for name in ('auth', 'rides', 'realtime'):
        assert by_name['ridersync-' + name]['REALTIME_AUTHORITY_ENABLED']['value'] == 'false'
    assert by_name['ridersync-rides']['AUTH_IDENTITY_MODE']['value'] == 'database'
    assert by_name['ridersync-auth']['EMAIL_DELIVERY_MODE']['value'] == 'direct'
    assert by_name['ridersync-realtime']['TELEMETRY_MODE']['value'] == 'redis'
    if plan != 'free':
        assert by_name['ridersync-realtime']['WS_MAX_STREAMS_PER_RIDE']['value'] == '128'
    assert not any(k.startswith('KAFKA_') for k in by_name['ridersync-realtime'])
    assert by_name['ridersync-events']['APP_ENV']['value'] == 'production'
    assert by_name['ridersync-rides']['SPRING_JPA_HIBERNATE_DDL_AUTO']['value'] == 'validate'
    assert by_name['ridersync-chat']['DB_URL']['fromService']['name'] == 'ridersync-events'

topics = json.loads((ROOT/'deploy/aiven/topics.json').read_text())['topics']
assert len(topics) == len(set(topics)) == 5
assert 'ride-telemetry' not in topics
catalyst = (ROOT/'deploy/catalyst/.env.example').read_text()
assert 'REALTIME_AUTHORITY_ENABLED=false' in catalyst and 'REALTIME_URL=https://' in catalyst
assert 'TELEMETRY_MODE=redis' in catalyst and 'APP_ENV=production' in catalyst
assert not any(line.startswith(('KAFKA_', 'DB_URL=')) for line in catalyst.splitlines())
print('PASS: six Render services, shared credentials, five Kafka topics, HTTP-only Catalyst GPS')
print('PASS: hybrid worksheet covers manual inputs, uses verified TLS and contains placeholder credentials')

trial = runpy.run_path(str(ROOT/'scripts/india_candidate.py'))['blueprint']()['services']
trial_by_name = {service['name']: service for service in trial}
assert len(trial) == 9
assert set(trial_by_name) == {'rs-sg-trial-' + name for name in expected | {'gateway', 'media', 'ai'}}
assert worksheet['MEDIA_SUPABASE_SERVICE_KEY'] == ''
for name, service in trial_by_name.items():
    assert service['autoDeployTrigger'] == 'off' and service['region'] == 'singapore'
    assert service['numInstances'] == (6 if name.endswith('-realtime') else 2)
    assert (ROOT / service['dockerfilePath']).is_file()
    keys = {e['key'] for e in service['envVars']}
    assert len(keys) == len(service['envVars'])
    if name.endswith('-gateway'):
        assert {'AI_URL', 'MEDIA_URL', 'REALTIME_URL', 'GPS_URL'} <= keys
    for entry in service['envVars']:
        if entry.get('sync') is False:
            assert entry['key'] in worksheet
        if 'fromService' in entry:
            source = entry['fromService']
            target = trial_by_name[source['name']]
            assert source['envVarKey'] in {e['key'] for e in target['envVars']} | {'RENDER_EXTERNAL_URL'}
print('PASS: isolated Singapore candidate, manual release, six realtime replicas and scoped origins')
task = runpy.run_path(str(ROOT/'scripts/india_candidate.py'))['mumbai_realtime']()
container = task['containerDefinitions'][0]
assert task['networkMode'] == 'awsvpc' and (task['cpu'], task['memory']) == ('512', '1024')
assert container['memory'] == 512
env = {item['name']: item['value'] for item in container['environment']}
assert env['REALTIME_AUTHORITY_ENABLED'] == 'true'
assert env['GOMAXPROCS'] == '1' and env['GOGC'] == '60'
assert env['TELEMETRY_MODE'] == 'redis' and env['WS_FANOUT_WINDOW_MS'] == '12'
assert env['WS_MAX_STREAMS_PER_RIDE'] == '128'
assert {item['name'] for item in container['secrets']} == {'JWT_SECRET', 'CORS_ORIGINS', 'RIDE_SERVICE_URL', 'REDIS_URL'}
print('PASS: Mumbai realtime task template matches trial stream limits and leaves secret ARNs unresolved')
