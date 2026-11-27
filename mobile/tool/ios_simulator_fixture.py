"""Use the launcher's existing disposable backend from an iOS simulator."""
from contextlib import contextmanager
import json
from pathlib import Path
import re
import tempfile
import uuid

import backend_smoke


LOGIN_KEYS = ('QA_EMAIL', 'QA_PASSWORD', 'QA_OWNER_EMAIL', 'QA_OWNER_PASSWORD')


def load(path):
    manifest = json.loads(path.read_text())
    if not isinstance(manifest, dict) or manifest.get('backend_success') is not True:
        raise ValueError('A successful backend_smoke.py credential manifest is required.')
    values = manifest.get('dart_defines')
    if not isinstance(values, dict):
        raise ValueError('Missing disposable fixture definitions.')
    for key in (*LOGIN_KEYS, 'QA_RUN_ID', 'QA_RENTAL_LISTING_ID', 'API_BASE_URL'):
        if not isinstance(values.get(key), str) or not values[key]:
            raise ValueError(f'Missing disposable fixture field {key}.')
    run_id = values['QA_RUN_ID']
    if (values.get('QA_ALLOW_LOCAL_TESTS') != 'true' or run_id != manifest.get('run_id')
            or not re.fullmatch('[a-z0-9]{10}', run_id)
            or values['QA_EMAIL'] != f'qa-{run_id}-rider@mobile.test'
            or values['QA_OWNER_EMAIL'] != f'qa-{run_id}-owner@mobile.test'):
        raise ValueError('The manifest must name the disposable accounts created by backend_smoke.py.')
    base = values['API_BASE_URL']
    if not base.endswith('/api/v1') or manifest.get('api_base_url') != base:
        raise ValueError('The manifest must name the local API gateway.')
    origin = backend_smoke.loopback_origin(base[:-len('/api/v1')])
    state = backend_smoke.local.load()
    if (manifest.get('stack_prefix') != state.get('prefix')
            or origin != state['urls']['gateway']):
        raise ValueError('The manifest belongs to a different backend. Regenerate it for the running stack.')
    # Recheck live container ownership and the fixture gateway before sending credentials.
    backend_smoke.Smoke(state, path).guard()
    controls = {'QA_ALLOW_LOCAL_TESTS': 'true', 'RIDERSYNC_IOS_QA': 'true',
                'API_BASE_URL': base, 'QA_MANIFEST_ID': run_id,
                'QA_RENTAL_LISTING_ID': values['QA_RENTAL_LISTING_ID']}
    return controls, {key: values[key] for key in LOGIN_KEYS}


@contextmanager
def definition_file(fixture, app_documents):
    controls, logins = fixture
    # Flutter embeds Dart defines in the kernel, Xcode config and DerivedData.
    # Keep logins only in the disposable simulator's data container at runtime.
    with tempfile.NamedTemporaryFile('w', dir=app_documents, prefix='ridersync-qa-',
                                     suffix='.json', delete=False) as private:
        private_path = Path(private.name)
        json.dump(logins, private)
    try:
        with tempfile.NamedTemporaryFile('w', suffix='.json') as public:
            json.dump({**controls, 'QA_RUN_ID': uuid.uuid4().hex[:12],
                       'QA_IOS_LOGIN_FILE': private_path.name}, public)
            public.flush()
            yield Path(public.name)
    finally:
        # The app also removes the copy from its current container after reading.
        private_path.unlink(missing_ok=True)
