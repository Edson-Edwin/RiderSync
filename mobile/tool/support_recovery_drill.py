#!/usr/bin/env python3
"""Rehearse #58 in a disposable RiderSync stack with synthetic accounts."""

import argparse
from datetime import datetime, timezone
from ipaddress import IPv4Address
import json
from pathlib import Path
import re
import subprocess
import tempfile
import time
from uuid import UUID

import local_device_backend as local
from support_route_probe import CASES, check_support_route
QUEUE = '/api/v1/admin/operations/cases'
RESTORE_DB = 'support_restore'


def expect(condition, message):
    if not condition:
        raise RuntimeError(message)


def sql(container, statement, database='render_test'):
    return local.docker('exec', container, 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1',
                        '-U', 'test', '-d', database, '-c', statement)


def staff_account(state, db, number):
    base = state['urls']['gateway']
    email = f'reviewer-{number}@mobile.test'
    local.ok(base, '/api/v1/auth/register', {
        'email': email, 'password': local.PASSWORD, 'full_name': f'Reviewer {"One" if number == 1 else "Two"}'})
    session = local.ok(base, '/api/v1/auth/verify-otp', {'email': email, 'otp': local.otp(state, email, 30)})
    identifier = UUID(session['user']['id'])
    sql(db, f"UPDATE auth_schema.users SET role='ROLE_ADMIN' WHERE id='{identifier}'")
    return local.ok(base, '/api/v1/auth/login', {
        'email': email, 'password': local.PASSWORD})['access_token']


def status_is(base, expected, path, token, body=None, method=None):
    received, _ = local.request(base, path, body, token, method)
    expect(received == expected, f'{method or "GET"} {path} gave {received}; expected {expected}')


def case_by_id(rows, identifier):
    return next((row for row in rows if row['id'] == identifier), None)


def verify_support(state, db):
    base, seed = state['urls']['gateway'], state['seed']
    owner, rider = [local.ok(base, '/api/v1/auth/login', {
        key: seed['accounts'][role][key] for key in ('email', 'password')})['access_token']
        for role in ('owner', 'rider')]
    reviewer, second = (staff_account(state, db, number) for number in (1, 2))
    ride = seed['ride_id']
    booking = state['rentals']['pending_booking_id']
    chat = local.ok(base, f'/api/v1/chat/messages?ride_id={ride}', token=rider)['messages']
    expect(bool(chat), 'Ride fixture contained no visible messages')
    moderation = {'category': 'MODERATION', 'subject': 'Synthetic harassment report',
                  'description': 'Synthetic evidence from the private case',
                  'reference_type': 'MESSAGE', 'reference_id': chat[0]['id']}
    started = time.monotonic()
    report = local.ok(base, CASES, moderation, rider)['id']
    acknowledged = time.monotonic()
    local.ok(base, CASES, {'category': 'DISPUTE', 'subject': 'Synthetic missed pickup',
                          'description': 'Synthetic booking support request',
                          'reference_type': 'BOOKING', 'reference_id': booking}, rider)
    local.ok(base, CASES, {'category': 'SUPPORT', 'subject': 'Synthetic stalled journey',
                          'description': 'Synthetic account support request'}, rider)
    local.ok(base, '/api/v1/users/me/deletion-request',
             {'password': local.PASSWORD, 'confirmation': 'DELETE'}, owner)
    expect(case_by_id(local.ok(base, CASES, token=owner), report) is None, 'Reported party saw private case')
    status_is(base, 403, QUEUE, owner)
    blind = case_by_id(local.ok(base, QUEUE, token=reviewer), report)
    expect(blind and blind['description'] is None and blind['reference_id'] is None
           and 'user_id' not in blind, 'Unassigned review exposed case evidence')
    status_is(base, 404, CASES, second, moderation, 'POST')
    local.ok(base, f'{QUEUE}/{report}/claim', {}, reviewer)
    claimed = time.monotonic()
    status_is(base, 404, f'{QUEUE}/{report}/claim', second, {}, 'POST')
    assigned = case_by_id(local.ok(base, f'{QUEUE}?status=IN_REVIEW', token=reviewer), report)
    expect(assigned and assigned['description'] == moderation['description'], 'Assigned reviewer could not see evidence')
    resolution = {'status': 'RESOLVED', 'resolution': 'Synthetic reviewer update',
                  'revision': assigned['revision']}
    status_is(base, 409, f'{QUEUE}/{report}', second, resolution, 'PATCH')
    local.ok(base, f'{QUEUE}/{report}', resolution, reviewer, 'PATCH')
    updated = time.monotonic()
    local.ok(base, f'{CASES}/{report}/appeal', {'reason': 'Synthetic appeal'}, rider)
    status_is(base, 404, f'{QUEUE}/{report}/claim', reviewer, {}, 'POST')
    local.ok(base, f'{QUEUE}/{report}/claim', {}, second)
    rider_id = seed['accounts']['rider']['user_id']
    local.ok(base, f'/api/v1/rides/{ride}/participants/{rider_id}', token=owner, method='DELETE')
    status_is(base, 403, f'/api/v1/rides/{ride}/join', rider, {}, 'POST')
    status_is(base, 403, f'/api/v1/chat/messages?ride_id={ride}', rider)
    print('Support intake, private assignment, appeals and ride removal verified.', flush=True)
    return {'id': report, 'reporter': rider, 'reported_party': owner, 'reviewer': second,
            'timings': {'case_acknowledgment': round(acknowledged - started, 3),
                        'assignment': round(claimed - started, 3),
                        'first_review_update': round(updated - started, 3)}}


def inventory(db, database):
    return json.loads(sql(db, """
        SELECT json_build_object(
          'rides', (SELECT count(*) FROM rides_schema.rides),
          'removed_riders', (SELECT count(*) FROM rides_schema.ride_moderation_removals),
          'events', (SELECT count(*) FROM events_schema.events),
          'tickets', (SELECT count(*) FROM events_schema.event_tickets),
          'bookings', (SELECT count(*) FROM rental_schema.bookings),
          'support_cases', (SELECT count(*) FROM auth_schema.support_cases),
          'account_removal_requests', (SELECT count(*) FROM auth_schema.support_cases
            WHERE category='ACCOUNT_DELETION'),
          'recorded_account_removals', (SELECT count(*) FROM auth_schema.account_deletions))
        """, database))


def restore(db, archive):
    with archive.open('wb') as output:
        subprocess.run(['docker', 'exec', db, 'pg_dump', '-U', 'test', '-Fc', 'render_test'],
                       check=True, stdout=output, timeout=120)
    local.docker('exec', db, 'createdb', '-U', 'test', RESTORE_DB)
    with archive.open('rb') as backup:
        subprocess.run(['docker', 'exec', '-i', db, 'pg_restore', '-U', 'test',
                        '--exit-on-error', '--single-transaction', '--no-owner', '--no-acl',
                        '-d', RESTORE_DB], check=True, stdin=backup, timeout=120)


def rehearse_rollback(state, previous_image, case):
    prefix = state['prefix']
    name = f'{prefix}-auth'
    original = json.loads(local.docker('inspect', name))[0]
    expect(original['Config']['Labels'][local.LABEL] == prefix, 'Auth container is not owned by this drill')
    expect(previous_image != original['Image'], 'Rollback must use a different retained auth image')
    network = original['NetworkSettings']['Networks'][prefix]
    address = str(IPv4Address(network['IPAddress']))
    binding, = original['NetworkSettings']['Ports']['8080/tcp']
    port = int(binding['HostPort'])
    expect(binding['HostIp'] == '127.0.0.1' and not original['Mounts'],
           'The local auth container must use a loopback port and no mounted data')
    base = state['urls']['gateway']
    local.docker('stop', name)
    started = time.monotonic()
    outage = check_support_route(base, case['reporter'])
    expect(outage['gateway']['status'] == 'ok', 'Gateway should remain live during the auth outage')
    support = outage['support']
    expect(support['status'] in ('timeout', 'connection_error') or support['http_status'] in (502, 503, 504),
           'The support probe did not detect the isolated outage')
    detected = time.monotonic()
    print(f'Gateway was live while the support probe reported {support["status"]}.', flush=True)
    env = {}
    for binding in original['Config']['Env']:
        key, value = binding.split('=', 1)
        env[key] = value
    env['SPRING_DATASOURCE_URL'] = f'jdbc:postgresql://{prefix}-db:5432/{RESTORE_DB}'
    local.docker('rm', name)
    args = ['run', '-d', '--name', name, '--network', prefix, '--ip', address,
            '--label', f'{local.LABEL}={prefix}', '-p', f'127.0.0.1:{port}:8080',
            *local.resource_limits('auth')]
    for key, value in env.items():
        args += ['-e', f'{key}={value}']
    local.docker(*args, previous_image)
    local.wait_for(state, 'auth', '/health', 120)
    recovery = check_support_route(base, case['reporter'])
    expect(all(probe['status'] == 'ok' for probe in recovery.values()), 'Gateway or support failed after rollback')
    report = case['id']
    restored = case_by_id(local.ok(base, CASES, token=case['reporter']), report)
    expect(restored and restored['status'] == 'IN_REVIEW' and restored['appealed'],
           'Appealed case state was lost in the restored app')
    expect(case_by_id(local.ok(base, CASES, token=case['reported_party']), report) is None,
           'Rollback exposed the private report to the reported party')
    assigned = case_by_id(local.ok(base, f'{QUEUE}?status=IN_REVIEW', token=case['reviewer']), report)
    expect(assigned and assigned['claimed_by_me'], 'Rollback lost the assigned reviewer')
    print('Previous auth image served the restored database with permissions intact.', flush=True)
    return ({'outage_detection': round(detected - started, 3),
             'rollback_readiness_and_checks': round(time.monotonic() - detected, 3)},
            {'outage': outage, 'recovery': recovery})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--previous-auth-image', required=True)
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--port', type=int, default=18001)
    args = parser.parse_args()
    if not re.fullmatch(r'sha256:[0-9a-f]{64}', args.previous_auth_image):
        parser.error('Supply a retained local image ID as recorded by Docker')
    if args.port == 8001 or not 1024 <= args.port <= 65535:
        parser.error('Use a nonprivileged port other than 8001')
    if args.report.exists():
        parser.error('Choose a new report path')
    local.docker('image', 'inspect', args.previous_auth_image)
    report = {'environment': 'local disposable Docker', 'started_at': datetime.now(timezone.utc).isoformat()}
    with tempfile.TemporaryDirectory(prefix='support-recovery-') as directory:
        local.RUNTIME = Path(directory)
        local.STATE = local.RUNTIME / 'state.json'
        try:
            local.up(args.port)
            state = local.load()
            db = f'{state["prefix"]}-db'
            case = verify_support(state, db)
            before = inventory(db, 'render_test')
            started = time.monotonic()
            archive = local.RUNTIME / 'local-fixtures.dump'
            restore(db, archive)
            archive.unlink()
            restore_duration = time.monotonic() - started
            expect(before == inventory(db, RESTORE_DB), 'Restored fixture counts differ from the source')
            timings, probes = rehearse_rollback(state, args.previous_auth_image, case)
            report.update(status='passed', counts=before, probes=probes, seconds={**case['timings'], **timings,
                          'backup_and_restore': round(restore_duration, 3)}, incident_communication={
                'acknowledgment': 'Support case access is temporarily interrupted in the synthetic drill.',
                'update': 'The gateway is responding. Account support is being checked against the isolated restore.',
                'resolution': 'The recovered support portal reopened synthetic cases and preserved reviewer permissions.',
            })
        finally:
            if local.STATE.exists():
                local.down(local.load())
    args.report.write_text(json.dumps(report, indent=2) + '\n')


if __name__ == '__main__':
    main()
