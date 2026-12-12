#!/usr/bin/env python3
"""Real API contract QA for the isolated mobile backend; retains a native-test manifest.

Run after local_device_backend.py up. Never targets a supplied remote URL or the
seeded phone accounts. Routing/email and sent GPS coordinates remain fixtures.
"""
import argparse
import base64
import datetime as dt
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

import local_device_backend as local


class ContractError(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise ContractError(message)


def loopback_origin(value):
    parsed = urllib.parse.urlsplit(value)
    require(parsed.scheme == 'http' and parsed.hostname == '127.0.0.1' and
            parsed.username is None and parsed.password is None and
            parsed.path in ('', '/') and not parsed.query and not parsed.fragment and
            parsed.port is not None and 1024 <= parsed.port <= 65535 and parsed.port != 8001,
            'QA only accepts the launcher loopback origins, never port 8001 or remote hosts.')
    return value.rstrip('/')


def png_signature(container, image):
    # The isolated media image already ships ImageMagick. Hash decoded pixels
    # and include dimensions so a lossless re-encoding can round-trip.
    signature = subprocess.run(
        ['docker', 'exec', '-i', container, 'magick', 'identify', '-format', '%wx%h:%#', 'png:-'],
        input=image, capture_output=True, check=True, timeout=15,
    ).stdout
    require(re.fullmatch(rb'[1-9][0-9]*x[1-9][0-9]*:[0-9a-f]{64}', signature),
            'Could not determine dimensions and pixel signature of uploaded PNG.')
    return signature


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def transport(url, method='GET', body=None, headers=None, raw=False):
    data = body if isinstance(body, bytes) else json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method,
                                 headers={'Content-Type': 'application/json', **(headers or {})})
    opener = urllib.request.build_opener(NoRedirect)
    try:
        response = opener.open(req, timeout=30)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        payload = response.read()
        if raw:
            return response.code, payload
        try:
            return response.code, json.loads(payload) if payload else None
        except ValueError:
            return response.code, {'non_json_response': True}


def public_evidence(value, sensitive_values=()):
    """Keep published QA evidence useful while credentials remain in the private manifest."""
    if isinstance(value, dict):
        return {key: '<redacted>' if key.lower() in ('password', 'access_token', 'refresh_token')
                else public_evidence(item, sensitive_values) for key, item in value.items()}
    if isinstance(value, list):
        return [public_evidence(item, sensitive_values) for item in value]
    if isinstance(value, str):
        for secret in sensitive_values:
            if isinstance(secret, str) and secret:
                value = value.replace(secret, '<redacted>')
    return value


class Smoke:
    def __init__(self, state, report):
        self.state = state
        self.path = Path(report)
        self.run_id = uuid.uuid4().hex[:10]
        self.sessions = {}
        self.resources = {}
        self.secret = None
        self.trace = []
        self.base = None
        self.report = {'schema_version': 1, 'run_id': self.run_id,
                       'started_at': dt.datetime.now(dt.timezone.utc).isoformat(),
                       'boundaries': ['Real local application services and persistence',
                                      'Email and routing are local fixtures',
                                      'GPS coordinates are synthetic API inputs, not device sensor verification',
                                      'Paid ticket checkout is intentionally unavailable'],
                       'cases': [], 'manifest': {'accounts': {}, 'resources': self.resources,
                       'cleanup_policy': 'Retain primary QA entities for native tests; scratch CRUD entities deleted and own test bookings cancelled.'}}

    def write(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        counts = {key: sum(case['status'] == key for case in self.report['cases']) for key in ['passed', 'failed', 'blocked']}
        self.report['summary'] = counts
        self.report['success'] = bool(self.report['cases']) and not counts['failed'] and not counts['blocked']
        temporary = self.path.with_suffix(self.path.suffix + '.tmp')
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        sensitive = [account.get('password') for account in self.report['manifest']['accounts'].values()]
        sensitive += [self.secret] + [value for session in self.sessions.values()
            for key, value in session.items() if key in ('access_token', 'refresh_token')]
        with os.fdopen(fd, 'w') as stream:
            json.dump(public_evidence(self.report, sensitive), stream, indent=2)
        os.replace(temporary, self.path)
        defines = {'QA_RUN_ID': self.run_id, 'QA_ALLOW_LOCAL_TESTS': 'true'}
        accounts = self.report['manifest']['accounts']
        for actor, prefix in [('rider', 'QA'), ('owner', 'QA_OWNER')]:
            if actor in accounts:
                defines[prefix + '_EMAIL'] = accounts[actor]['email']
                defines[prefix + '_PASSWORD'] = accounts[actor]['password']
        if self.base:
            defines['API_BASE_URL'] = self.base + '/api/v1'
        if self.resources.get('rental_listing_id'):
            defines['QA_RENTAL_LISTING_ID'] = self.resources['rental_listing_id']
        manifest = {**self.report['manifest'], 'run_id': self.run_id,
                    'backend_success': self.report['success'], 'dart_defines': defines}
        manifest_path = self.path.parent / 'backend-manifest.json'
        fd = os.open(manifest_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, 'w') as stream:
            json.dump(manifest, stream, indent=2)

    def case(self, name, action, needs=()):
        started = time.monotonic()
        self.trace = []
        result = {'name': name}
        missing = [key for key in needs if key not in self.sessions and key not in self.resources]
        if missing:
            result.update(status='blocked', error='Missing prerequisites: ' + ', '.join(missing))
        else:
            try:
                evidence = action()
                result.update(status='passed', evidence=evidence or {})
            except Exception as error:
                # Request bodies and response payloads never enter failure reports:
                # refresh/access tokens remain only in memory, not shared evidence.
                message = str(error)
                secrets = [self.secret] + [value for session in self.sessions.values()
                    for key, value in session.items() if key in ('access_token', 'refresh_token')]
                for secret in secrets:
                    if isinstance(secret, str) and secret:
                        message = message.replace(secret, '<redacted>')
                result.update(status='failed', error=f'{type(error).__name__}: {message[:500]}')
        result['duration_seconds'] = round(time.monotonic() - started, 3)
        result['http'] = self.trace
        self.report['cases'].append(result)
        self.write()
        print(f'{result["status"].upper()}: {name}', flush=True)
        return result['status'] == 'passed'

    def call(self, method, path, actor=None, body=None, expect=(200, 201, 204), headers=None, raw=False, token=None):
        require(self.base is not None, 'Environment guard must pass before API calls.')
        require(path.startswith('/api/v1/') and not path.startswith('//'), 'Only versioned local API paths are allowed.')
        values = dict(headers or {})
        access = token if token is not None else self.sessions[actor]['access_token'] if actor else None
        if access is not None:
            values['Authorization'] = 'Bearer ' + access
        code, payload = transport(self.base + path, method, body, values, raw)
        self.trace.append({'method': method, 'path': path, 'status': code, 'expected': list(expect)})
        require(code in expect, f'{method} {path}: HTTP {code}, expected {list(expect)}')
        return payload

    def guard(self):
        prefix = self.state.get('prefix', '')
        require(bool(re.fullmatch(r'rs-mobile-device-[0-9a-f]{8}', prefix)), 'State is not an isolated mobile backend run.')
        for name in ['gateway', 'fixture', *local.SERVICES]:
            loopback_origin(self.state['urls'][name])
            info = json.loads(local.docker('inspect', prefix + '-' + name))[0]
            require(info.get('Config', {}).get('Labels', {}).get(local.LABEL) == prefix, f'{name} container is not owned by this run.')
            require(info['State']['Running'], f'{name} container is not running.')
            require(prefix in info['NetworkSettings']['Networks'], f'{name} is not on the isolated network.')
            published = (info['NetworkSettings'].get('Ports') or {}).get('8080/tcp') or []
            expected_port = str(urllib.parse.urlsplit(self.state['urls'][name]).port)
            require(any(binding.get('HostIp') == '127.0.0.1' and binding.get('HostPort') == expected_port for binding in published),
                    f'{name} URL does not match its owned container port.')
            env = dict(value.split('=', 1) for value in info['Config'].get('Env', []) if '=' in value)
            if name == 'auth':
                require(env.get('EMAIL_API_URL') == f'http://{prefix}-fixture:8080/email', 'Auth must use the local email sink.')
                require(env.get('SPRING_DATASOURCE_URL') == f'jdbc:postgresql://{prefix}-db:5432/render_test', 'Auth must use the isolated database.')
                self.secret = env.get('JWT_SECRET')
                require(self.secret and self.secret.startswith('test-only-mobile-'), 'Auth must use the disposable launcher secret.')
            if name == 'rides':
                require(env.get('ROUTING_API_URL') == f'http://{prefix}-fixture:8080', 'Routes must use the local fixture.')
        network = json.loads(local.docker('network', 'inspect', prefix))[0]
        require(network.get('Labels', {}).get(local.LABEL) == prefix, 'Network ownership mismatch.')
        base = loopback_origin(self.state['urls']['gateway'])
        status, health = transport(base + '/health')
        require(status == 200 and health == {'local': True}, 'Gateway is not the local fixture gateway.')
        status, mail = transport(self.state['urls']['fixture'] + '/')
        require(status == 200 and isinstance(mail, list), 'Local email sink is unavailable.')
        self.base = base
        self.report['manifest']['api_base_url'] = base + '/api/v1'
        self.report['manifest']['stack_prefix'] = prefix
        return {'gateway': base, 'isolated_prefix': prefix, 'services': local.SERVICES}

    def account(self, kind):
        email = f'qa-{self.run_id}-{kind}@mobile.test'
        password = 'QaMobile123!'
        name = {'owner': 'Asha Nair', 'rider': "Élodie O'Neill", 'outsider': 'Jan Dvořák'}[kind]
        self.report['manifest']['accounts'][kind] = {'email': email, 'password': password}
        self.call('POST', '/api/v1/auth/register', body={'email': email, 'password': password, 'full_name': name})
        code = local.otp(self.state, email, wait=45)
        wrong = code[:-1] + str((int(code[-1]) + 1) % 10)
        self.call('POST', '/api/v1/auth/verify-otp', body={'email': email, 'otp': wrong}, expect=(400,))
        session = self.call('POST', '/api/v1/auth/verify-otp', body={'email': email, 'otp': code})
        require(session.get('access_token') and session.get('refresh_token'), 'Verified account did not return both tokens.')
        self.sessions[kind] = session
        self.report['manifest']['accounts'][kind]['user_id'] = session['user']['id']
        profile = self.call('GET', '/api/v1/users/me', kind)
        require(profile['email'] == email, 'Verified identity differs from registered account.')
        require(profile['full_name'] == name, 'The registered name did not round-trip.')
        return {'user_id': profile['id'], 'email': email, 'otp_wrong_rejected': True}

    def session_refresh(self):
        account = self.report['manifest']['accounts']['rider']
        self.call('POST', '/api/v1/auth/login', body={'email': account['email'], 'password': 'WrongPassword123!'}, expect=(400, 401))
        logged = self.call('POST', '/api/v1/auth/login', body={'email': account['email'], 'password': account['password']})
        old = logged['refresh_token']
        renewed = self.call('POST', '/api/v1/auth/refresh', body={'refresh_token': old})
        require(renewed['refresh_token'] != old, 'Refresh token did not rotate.')
        self.sessions['rider'] = renewed
        self.call('POST', '/api/v1/auth/refresh', body={'refresh_token': old}, expect=(401,))
        profile = self.call('GET', '/api/v1/users/me', 'rider')
        require(profile['id'] == account['user_id'], 'Session refresh changed identity.')
        self.call('GET', '/api/v1/users/me', expect=(401,))
        return {'refresh_rotated': True, 'old_refresh_rejected': True}

    def profile_crud(self):
        name = 'Élodie Dvořák'
        self.call('PATCH', '/api/v1/users/me', 'rider', {'full_name': name, 'phone_number': '+919000000123', 'nationality': 'India', 'blood_group': 'O+', 'gender': 'Other', 'date_of_birth': '1995-05-15'})
        require(self.call('GET', '/api/v1/users/me', 'rider')['full_name'] == name, 'Profile update did not persist.')
        bike = {'make': 'Honda', 'model': 'CB350', 'year': 2025, 'displacement_cc': 350, 'license_plate': 'QA-' + self.run_id, 'is_primary': True}
        added = self.call('POST', '/api/v1/users/me/motorcycles', 'rider', bike)
        self.resources['scratch_motorcycle_id'] = added['id']
        bike['model'] = 'CB350 Updated'
        self.call('PUT', '/api/v1/users/me/motorcycles/' + added['id'], 'rider', bike)
        saved = self.call('GET', '/api/v1/users/me/motorcycles', 'rider')
        require(any(item['id'] == added['id'] and item['model'] == bike['model'] for item in saved), 'Garage edit did not persist.')
        require(not self.call('GET', '/api/v1/users/me/motorcycles', 'outsider'), 'Private garage leaked into another account.')
        self.call('DELETE', '/api/v1/users/me/motorcycles/' + added['id'], 'rider')
        require(not self.call('GET', '/api/v1/users/me/motorcycles', 'rider'), 'Garage delete did not persist.')
        contact = {'name': 'QA Contact', 'relationship': 'Friend', 'phone_number': '+919000000124'}
        added_contact = self.call('POST', '/api/v1/users/me/emergency-contacts', 'rider', contact)
        self.resources['scratch_contact_id'] = added_contact['id']
        contact['name'] = 'QA Updated Contact'
        self.call('PUT', '/api/v1/users/me/emergency-contacts/' + added_contact['id'], 'rider', contact)
        require(self.call('GET', '/api/v1/users/me/emergency-contacts', 'rider')[0]['name'] == contact['name'], 'Contact edit did not persist.')
        require(not self.call('GET', '/api/v1/users/me/emergency-contacts', 'outsider'), 'Contacts leaked into another account.')
        self.call('DELETE', '/api/v1/users/me/emergency-contacts/' + added_contact['id'], 'rider')
        require(not self.call('GET', '/api/v1/users/me/emergency-contacts', 'rider'), 'Contact delete did not persist.')
        return {'deleted_scratch_motorcycle': added['id'], 'deleted_scratch_contact': added_contact['id']}

    def media(self):
        boundary = 'qa-' + uuid.uuid4().hex
        image = (local.ROOT / 'mobile' / 'assets' / 'brand' / 'logo.png').read_bytes()
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="qa-logo.png"\r\nContent-Type: image/png\r\n\r\n').encode() + image + f'\r\n--{boundary}--\r\n'.encode()
        headers = {'Content-Type': 'multipart/form-data; boundary=' + boundary}
        self.call('POST', '/api/v1/media/upload', body=body, headers=headers, expect=(401,))
        result = self.call('POST', '/api/v1/media/upload', 'rider', body, headers=headers)
        self.resources['media_url'] = result['url']
        url = urllib.parse.urljoin(self.base, result['url'])
        require(url.startswith(self.base + '/api/v1/media/files/'), 'Upload returned a non-local media URL.')
        path = urllib.parse.urlsplit(url).path
        payload = self.call('GET', path, raw=True)
        container = self.state['prefix'] + '-media'
        require(png_signature(container, image) == png_signature(container, payload),
                'Downloaded profile image dimensions or pixels differ from the uploaded logo.')
        self.call('PATCH', '/api/v1/users/me', 'rider', {'avatar_url': url})
        require(self.call('GET', '/api/v1/users/me', 'rider')['avatar_url'] == url, 'Profile image URL did not persist.')
        self.resources['media_url'] = result['url']
        return {'url': result['url'], 'bytes': len(payload), 'sha256': hashlib.sha256(payload).hexdigest()}

    def ride_body(self, suffix, privacy='PUBLIC'):
        return {'title': f'QA {self.run_id} {suffix}', 'description': 'Isolated automated contract test ride.', 'privacy': privacy, 'vehicle_profile': 'motorcycle',
                'scheduled_at': (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=3)).isoformat(),
                'waypoints': [{'sequence_order': i, 'location_name': name, 'latitude': 9 + i * .01, 'longitude': 76 + i * .01, 'is_stopover': False}
                              for i, name in enumerate(['QA start', 'QA finish'])]}

    def rides(self):
        rejected = self.call('POST', '/api/v1/rides', 'owner', self.ride_body('friends', 'FRIENDS'), expect=(400,))
        require(rejected.get('field') == 'privacy', 'Unsupported ride visibility must identify the privacy field.')
        ride = self.call('POST', '/api/v1/rides', 'owner', self.ride_body('public'))
        self.resources['ride_id'] = ride['id']
        private = self.call('POST', '/api/v1/rides', 'owner', self.ride_body('private', 'PRIVATE'))
        self.resources.update(ride_id=ride['id'], private_ride_id=private['id'], private_join_code=private['join_code'])
        discoverable = self.call('GET', f'/api/v1/rides?search={self.run_id}', 'outsider')
        require({item['id'] for item in discoverable} == {ride['id']}, 'Only the deliberately public test ride should appear in discovery.')
        self.call('POST', f'/api/v1/rides/{ride["id"]}/join', 'rider', {})
        membership = self.call('GET', f'/api/v1/rides/{ride["id"]}/membership', 'rider')
        require(membership['member'] is True, 'Public join did not create membership.')
        self.call('GET', f'/api/v1/rides/{private["id"]}', 'outsider', expect=(403,))
        self.call('GET', f'/api/v1/rides/{private["id"]}', expect=(401,))
        self.call('POST', f'/api/v1/rides/{private["id"]}/join', 'outsider', {}, expect=(403,))
        self.call('DELETE', f'/api/v1/rides/{ride["id"]}', 'rider', expect=(403,))
        return {'public_ride_id': ride['id'], 'private_ride_id': private['id']}

    def invitations(self):
        ride = self.resources['private_ride_id']
        user = self.report['manifest']['accounts']['rider']
        self.call('POST', f'/api/v1/rides/{ride}/invite', 'owner', {'email': user['email']})
        invitations = self.call('GET', '/api/v1/rides/invitations/me', 'rider')
        require(any(item['ride_id'] == ride and item['status'] == 'INVITED' for item in invitations), 'Private invitation not visible to recipient.')
        self.call('POST', f'/api/v1/rides/{ride}/participants/{user["user_id"]}/accept', 'rider', {})
        require(self.call('GET', f'/api/v1/rides/{ride}/membership', 'rider')['member'], 'Accepted invitation did not join ride.')
        self.call('GET', f'/api/v1/rides/{ride}', 'rider')
        self.call('POST', '/api/v1/rides/join-by-code/' + self.resources['private_join_code'], 'outsider', {})
        require(self.call('GET', f'/api/v1/rides/{ride}/membership', 'outsider')['member'], 'Code join did not create membership.')
        self.call('POST', f'/api/v1/rides/{ride}/leave', 'outsider', {})
        require(not self.call('GET', f'/api/v1/rides/{ride}/membership', 'outsider')['member'], 'Leaving did not revoke membership.')
        self.call('GET', f'/api/v1/rides/{ride}', 'outsider', expect=(403,))
        return {'invitation_accepted': True, 'code_join_and_leave': True}

    def chat(self):
        ride = self.resources['ride_id']
        path = '/api/v1/chat/messages?ride_id=' + ride
        self.call('GET', path, 'outsider', expect=(403,))
        self.call('GET', path, expect=(401,))
        sent = []
        for index in range(55):
            sent.append(self.call('POST', '/api/v1/chat/messages', 'owner', {'ride_id': ride, 'content': f'QA message {index:02d}', 'sender_id': 'forged'}, headers={'Idempotency-Key': f'{self.run_id}-chat-{index}'}))
        require(sent[0]['sender_id'] == self.sessions['owner']['user']['id'], 'Chat accepted forged sender identity.')
        repeated = self.call('POST', '/api/v1/chat/messages', 'owner', {'ride_id': ride, 'content': 'QA message 00'}, headers={'Idempotency-Key': self.run_id + '-chat-0'})
        require(repeated['id'] == sent[0]['id'], 'Idempotent chat retry created another message.')
        self.call('POST', '/api/v1/chat/messages', 'owner', {'ride_id': ride, 'content': 'Changed'}, headers={'Idempotency-Key': self.run_id + '-chat-0'}, expect=(409,))
        page = self.call('GET', path, 'rider')
        require(page['has_more'] and len(page['messages']) == 50, 'Chat latest page is not bounded to 50 messages.')
        older = self.call('GET', path + '&before_sequence=' + str(page['messages'][0]['sequence']), 'rider')
        require(len(older['messages']) == 5 and not older['has_more'], 'Older chat cursor did not return the first five messages.')
        message = sent[-1]
        self.call('POST', '/api/v1/chat/receipts', 'rider', {'ride_id': ride, 'message_ids': [message['id']], 'state': 'read'})
        receipt = self.call('GET', f'/api/v1/chat/receipts?ride_id={ride}&message_id={message["id"]}', 'owner')
        require(receipt[0]['read_count'] == 1, 'Read receipt not visible to sender.')
        self.call('POST', '/api/v1/chat/clear', 'rider', {'ride_id': ride, 'through_sequence': str(sent[4]['sequence'])})
        require(not self.call('GET', path, 'rider')['has_more'], 'Personal clear did not remove earlier messages from recipient history.')
        require(self.call('GET', path, 'owner')['has_more'], 'Personal clear erased shared sender history.')
        self.call('GET', '/api/v1/chat/conversations?page=0', 'rider')
        return {'messages_sent': 55, 'latest_count': 50, 'older_count': 5, 'read_receipt': True, 'personal_clear_isolated': True}

    def tracking(self):
        active = self.call('POST', '/api/v1/rides', 'owner', self.ride_body('tracking'))
        ride = active['id']
        self.call('POST', f'/api/v1/rides/{ride}/join', 'rider', {})
        self.call('POST', f'/api/v1/rides/{ride}/start', 'owner', {})
        point = {'ride_id': ride, 'latitude': 9.005, 'longitude': 76.005, 'speed_kmh': 15, 'heading': 45, 'timestamp': dt.datetime.now(dt.timezone.utc).isoformat()}
        self.call('POST', '/api/v1/ws/broadcast', 'outsider', point, expect=(403,))
        self.call('POST', '/api/v1/ws/broadcast', 'owner', point, expect=(403,))
        sharing = f'/api/v1/rides/{ride}/group-sharing'
        grant = self.call('POST', sharing, 'owner',
                          {'request_id': str(uuid.uuid4()), 'duration_minutes': 60})
        grant_path = sharing + '/' + grant['grant_id']
        headers = {'X-Ride-Sharing-Grant': grant['grant_id']}
        self.call('POST', '/api/v1/ws/broadcast', 'owner', point, headers=headers)
        locations = self.call('GET', '/api/v1/ws/locations?ride_id=' + ride, 'rider')
        require(any(abs(item['latitude'] - point['latitude']) < .00001 for item in locations), 'Location broadcast not visible to fellow rider.')
        self.call('GET', '/api/v1/gps/ride/' + ride, 'outsider', expect=(403,))
        gps = self.call('GET', '/api/v1/gps/ride/' + ride, 'rider')
        require(gps['count'] == 1, 'GPS shared snapshot differs from realtime snapshot.')
        self.call('DELETE', grant_path, 'owner')
        self.call('POST', '/api/v1/ws/broadcast', 'owner', point, expect=(403,), headers=headers)
        require(self.call('GET', '/api/v1/gps/ride/' + ride, 'rider')['count'] == 0, 'Stop sharing left an active location.')
        require(not self.call('GET', '/api/v1/ws/locations?ride_id=' + ride, 'rider'),
                'Realtime retained a location after the grant ended.')
        self.call('POST', f'/api/v1/rides/{ride}/end', 'owner', {})
        return {'broadcast_and_stop': True, 'outsider_denied': True, 'explicit_grant_enforced': True}

    def lifecycle(self):
        ride = self.resources['private_ride_id']
        self.call('POST', f'/api/v1/rides/{ride}/start', 'rider', {}, expect=(403,))
        require(self.call('POST', f'/api/v1/rides/{ride}/start', 'owner', {})['status'] == 'ACTIVE', 'Start did not activate ride.')
        require(self.call('POST', f'/api/v1/rides/{ride}/end', 'owner', {})['status'] == 'COMPLETED', 'Finish did not complete ride.')
        self.call('POST', '/api/v1/rides/join-by-code/' + self.resources['private_join_code'], 'outsider', {}, expect=(409,))
        return {'private_ride_final_status': 'COMPLETED', 'public_ride_retained_planned': self.resources['ride_id']}

    def event_body(self, suffix, **extra):
        return {'title': f'QA {self.run_id} {suffix}', 'description': 'Isolated automated event contract verification.', 'event_type': 'MEETUP',
                'start_at': (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=4)).isoformat(), 'location_name': 'QA Fort Kochi', 'latitude': 9.9, 'longitude': 76.2, 'is_paid': False, **extra}

    def events(self):
        event = self.call('POST', '/api/v1/events', 'owner', self.event_body('native meetup'))
        self.resources['event_id'] = event['id']
        capacity = self.call('POST', '/api/v1/events', 'owner', self.event_body('waitlist', capacity=1))
        path = '/api/v1/events/' + capacity['id']
        self.resources['waitlist_event_id'] = capacity['id']
        require(self.call('POST', path + '/rsvp', 'owner', {})['status'] == 'GOING', 'First RSVP should be GOING.')
        require(self.call('POST', path + '/rsvp', 'rider', {})['status'] == 'WAITLISTED', 'Capacity must create a waitlist entry.')
        require(self.call('GET', path, 'rider')['rsvp_status'] == 'WAITLISTED', 'Persisted waitlist status lost on read.')
        self.call('POST', path + '/bookmark', 'rider', {})
        require(self.call('GET', path, 'rider')['is_bookmarked'], 'Bookmark was not persisted.')
        self.call('DELETE', path + '/bookmark', 'rider')
        require(not self.call('GET', path, 'rider')['is_bookmarked'], 'Bookmark delete did not persist.')
        self.call('DELETE', path + '/rsvp', 'owner')
        promoted = self.call('GET', path, 'rider')
        require(promoted['rsvp_status'] == 'GOING' and promoted['attendee_count'] == 1, 'Cancellation did not promote waitlisted rider.')
        self.call('DELETE', path + '/rsvp', 'rider')
        require(self.call('GET', path, 'rider')['attendee_count'] == 0, 'RSVP cancellation did not release capacity.')
        self.call('PATCH', path, 'rider', {'title': 'Unauthorized'}, expect=(403,))
        self.call('PATCH', path, 'owner', {'title': f'QA {self.run_id} edited', 'status': 'CANCELLED'})
        require(self.call('GET', path, 'owner')['status'] == 'CANCELLED', 'Owner cancellation did not persist.')
        self.call('POST', path + '/rsvp', 'outsider', {}, expect=(422,))
        self.call('DELETE', path, 'owner')
        self.call('GET', path, 'owner', expect=(404,))
        return {'open_native_event': event['id'], 'deleted_scratch_event': capacity['id'], 'waitlist_promotion': True}

    def expired_reads(self):
        original = self.sessions['rider']['access_token'].split('.')
        header = json.loads(base64.urlsafe_b64decode(original[0] + '=' * (-len(original[0]) % 4)))
        claims = json.loads(base64.urlsafe_b64decode(original[1] + '=' * (-len(original[1]) % 4)))
        claims['exp'] = int(time.time()) - 60
        encoded = base64.urlsafe_b64encode(json.dumps(claims, separators=(',', ':')).encode()).decode().rstrip('=')
        message = original[0] + '.' + encoded
        digest = {'HS256': hashlib.sha256, 'HS384': hashlib.sha384, 'HS512': hashlib.sha512}[header['alg']]
        signature = base64.urlsafe_b64encode(hmac.new(self.secret.encode(), message.encode(), digest).digest()).decode().rstrip('=')
        expired = message + '.' + signature
        self.call('GET', '/api/v1/events/' + self.resources['event_id'], token=expired, expect=(401,))
        self.call('GET', '/api/v1/rides?mineOnly=true', token=expired, expect=(401,))
        self.call('GET', '/api/v1/events/' + self.resources['event_id'])
        self.call('GET', '/api/v1/rides?limit=1')
        return {'expired_personalized_reads_rejected': True, 'anonymous_public_reads_allowed': True}

    def tickets(self):
        self.call('GET', '/api/v1/users/me/tickets', expect=(401,))
        require(not self.call('GET', '/api/v1/users/me/tickets', 'rider'), 'Fresh rider unexpectedly has tickets.')
        paid = self.call('POST', '/api/v1/events', 'owner', self.event_body('paid boundary', is_paid=True, ticket_price=100))
        self.call('POST', f'/api/v1/events/{paid["id"]}/tickets/checkout', 'rider', {}, expect=(503,))
        require(not self.call('GET', '/api/v1/users/me/tickets', 'rider'), 'Unavailable checkout created an admission ticket.')
        self.call('DELETE', '/api/v1/events/' + paid['id'], 'owner')
        return {'ticket_route_authenticated': True, 'checkout_unavailable_without_false_admission': True, 'deleted_paid_event': paid['id']}

    def rentals(self):
        self.call('POST', '/api/v1/rent/owner/onboard', 'owner', {'businessName': 'QA Rentals ' + self.run_id})
        agency = self.call('POST', '/api/v1/rent/agencies', 'owner', {'name': 'QA Agency ' + self.run_id, 'latitude': 9.9, 'longitude': 76.2, 'contactInfo': self.report['manifest']['accounts']['owner']['email'], 'address': 'QA Fort Kochi'})
        self.resources['rental_agency_id'] = agency['id']
        latitude = 9.9 + int(self.run_id[:4], 16) / 100000000
        longitude = 76.2 + int(self.run_id[4:8], 16) / 100000000
        bike = self.call('POST', '/api/v1/users/me/motorcycles', 'owner', {'make': 'Honda', 'model': 'CB350', 'year': 2025, 'displacement_cc': 350, 'license_plate': 'QA-RENT-' + self.run_id})
        self.resources['rental_motorcycle_id'] = bike['id']
        listing = self.call('POST', '/api/v1/rent/bikes', 'owner', {'motorcycleId': bike['id'], 'agencyId': agency['id'], 'hasRentalPermission': True,
            'hasRc': True, 'hasPermit': True, 'hasInsurance': True, 'hasPuc': True, 'latitude': latitude, 'longitude': longitude,
            'make': 'Honda', 'model': 'CB350', 'bikeTitle': f'QA {self.run_id} Honda CB350', 'year': 2025, 'displacementCc': 350, 'hourlyPrice': 200, 'dailyPrice': 1200, 'monthlyPrice': 24000,
            'description': 'Fresh disposable native QA fleet.', 'primaryImageUrl': self.resources.get('media_url')})
        self.resources.update(rental_listing_id=listing['id'], rental_agency_id=agency['id'], rental_motorcycle_id=bike['id'])
        data = self.call('GET', f'/api/v1/rent/agencies/{agency["id"]}/bikes?paginate=true', 'rider')
        items = data['data'] if isinstance(data, dict) else data
        require(any(item['id'] == listing['id'] for item in items), 'Agency fleet does not expose its newly created listing.')
        for rate in ['ALL', 'HOURLY', 'DAILY', 'MONTHLY']:
            # A unique point sorts this fresh listing first, independent of prior QA runs.
            nearby = self.call('GET', f'/api/v1/rent/bikes/nearby?lat={latitude}&lon={longitude}&radius=10000&paginate=true&sort=distance&pricing=' + rate, 'rider')
            require(any(item['id'] == listing['id'] for item in nearby['data']), f'Rental missing from {rate} discovery.')
        start = dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=20)
        body = {'listingId': listing['id'], 'startTime': start.isoformat(), 'endTime': (start + dt.timedelta(hours=25)).isoformat(), 'pricingUnit': 'DAILY'}
        key = self.run_id + '-booking'
        booking = self.call('POST', '/api/v1/rent/bookings', 'rider', body, headers={'Idempotency-Key': key})
        self.resources['qa_booking_id'] = booking['id']
        require(booking['status'] == 'PENDING' and booking['totalAmount'] == 2400 and booking['paymentStatus'] == 'UNPAID', 'Booking quote/status did not match 25-hour two-day request.')
        retry = self.call('POST', '/api/v1/rent/bookings', 'rider', body, headers={'Idempotency-Key': key})
        require(retry['id'] == booking['id'], 'Repeated booking created duplicate reservation.')
        changed = {**body, 'endTime': (start + dt.timedelta(hours=26)).isoformat()}
        conflict = self.call('POST', '/api/v1/rent/bookings', 'rider', changed, headers={'Idempotency-Key': key}, expect=(409,))
        require(conflict.get('field') == 'idempotencyKey', 'Changed booking details must conflict with the original retry key.')
        self.call('POST', '/api/v1/rent/bookings', 'outsider', body, headers={'Idempotency-Key': key}, expect=(409,))
        self.call('POST', '/api/v1/rent/bookings', 'outsider', body, headers={'Idempotency-Key': key + '-conflict'}, expect=(409,))
        self.call('PATCH', f'/api/v1/rent/bookings/{booking["id"]}/status?status=CONFIRMED', 'rider', expect=(403,))
        self.call('PATCH', f'/api/v1/rent/bookings/{booking["id"]}/status?status=CONFIRMED', 'owner')
        mine = self.call('GET', '/api/v1/rent/bookings/me', 'rider')
        require(any(item['id'] == booking['id'] and item['status'] == 'CONFIRMED' for item in mine), 'Owner confirmation not visible to renter.')
        self.call('PATCH', f'/api/v1/rent/bookings/{booking["id"]}/status?status=CANCELLED', 'rider')
        final = self.call('GET', '/api/v1/rent/bookings/me', 'rider')
        require(any(item['id'] == booking['id'] and item['status'] == 'CANCELLED' for item in final), 'Renter cancellation did not persist.')
        return {'listing_id': listing['id'], 'booking_id': booking['id'], 'booking_final_status': 'CANCELLED', 'conflict_and_owner_authorization': True}

    def run(self):
        if not self.case('isolated_environment_guard', self.guard):
            return False
        for kind in ['owner', 'rider', 'outsider']:
            self.case('registration_otp_' + kind, lambda kind=kind: self.account(kind))
        self.case('session_login_refresh_rotation', self.session_refresh, ['rider'])
        self.case('profile_garage_contact_crud', self.profile_crud, ['rider', 'outsider'])
        self.case('authenticated_media_upload_profile', self.media, ['rider'])
        self.case('ride_create_join_privacy', self.rides, ['owner', 'rider', 'outsider'])
        self.case('private_invitation_code_and_leave', self.invitations, ['private_ride_id', 'rider', 'outsider'])
        self.case('chat_pagination_idempotency_receipts_privacy', self.chat, ['ride_id', 'rider', 'outsider'])
        self.case('tracking_membership_snapshot_stop', self.tracking, ['ride_id', 'rider', 'outsider'])
        self.case('ride_owner_lifecycle', self.lifecycle, ['private_ride_id', 'rider', 'outsider'])
        self.case('events_waitlist_bookmark_owner_crud', self.events, ['owner', 'rider', 'outsider'])
        self.case('expired_optional_auth_refresh_signal', self.expired_reads, ['event_id', 'rider'])
        self.case('ticket_auth_and_checkout_boundary', self.tickets, ['owner', 'rider'])
        self.case('rental_discovery_booking_conflict_cancel', self.rentals, ['owner', 'rider', 'outsider'])
        self.report['finished_at'] = dt.datetime.now(dt.timezone.utc).isoformat()
        self.write()
        return self.report['success']


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report', required=True, type=Path)
    args = parser.parse_args(argv)
    try:
        state = local.load()
    except Exception:
        state = {}
    runner = Smoke(state, args.report)
    passed = runner.run()
    print(json.dumps({'success': passed, 'summary': runner.report['summary'], 'report': str(args.report)}))
    return 0 if passed else 1


if __name__ == '__main__':
    sys.exit(main())
