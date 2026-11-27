"""Reuse a recently completed, identical check on the other release branch."""
import hashlib
import json
import os
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

PEER_REFS = {
    'refs/heads/main': 'microservices',
    'refs/heads/microservices': 'main',
}
MAX_AGE = timedelta(hours=2)


def github_api(endpoint):
    response = subprocess.run(
        ['gh', 'api', endpoint], check=True, capture_output=True,
        text=True, timeout=10,
    )
    return json.loads(response.stdout)


def selection_key(selection):
    if not isinstance(selection, dict) or not selection:
        raise ValueError('Expected a nonempty object for CI_SELECTION')
    payload = json.dumps(selection, sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(payload.encode()).hexdigest()


def matching_run(env, workflow, job_name, key, now, api):
    peer = PEER_REFS.get(env.get('GITHUB_REF'))
    if not peer or env.get('GITHUB_EVENT_NAME') != 'push' or env.get('GITHUB_RUN_ATTEMPT') != '1':
        return None

    repo = env['GITHUB_REPOSITORY']
    sha = env['GITHUB_SHA']
    query = urlencode({'branch': peer, 'event': 'push', 'head_sha': sha, 'per_page': 1})
    runs = api(f'repos/{repo}/actions/workflows/{workflow}/runs?{query}')['workflow_runs']
    if not runs:
        return None
    run = runs[0]
    if (run['event'] != 'push' or run['head_branch'] != peer or run['head_sha'] != sha
            or run['path'] != f'.github/workflows/{workflow}'
            or run['status'] != 'completed' or run['conclusion'] != 'success'
            or run['run_attempt'] != 1 or run['head_repository']['id'] != int(env['GITHUB_REPOSITORY_ID'])):
        return None

    # Bound the age of the original checks, including their time in the queue.
    created = datetime.fromisoformat(run['created_at'].replace('Z', '+00:00'))
    if not timedelta(0) <= now - created <= MAX_AGE:
        return None
    run_id = int(run['id'])
    jobs = api(f'repos/{repo}/actions/runs/{run_id}/attempts/1/jobs?per_page=100')['jobs']
    marker = f'Verified selection {key}'
    for job in jobs:
        if job['name'] == job_name and job['conclusion'] == 'success':
            if any(step['name'] == marker and step['conclusion'] == 'success' for step in job['steps']):
                return run_id
    return None


def main(workflow, job_name):
    key = selection_key(json.loads(os.environ['CI_SELECTION']))
    try:
        run_id = matching_run(os.environ, workflow, job_name, key, datetime.now(timezone.utc), github_api)
    except (subprocess.SubprocessError, OSError, KeyError, ValueError, TypeError) as error:
        # An unavailable or unexpected API response always falls back to running the checks.
        print(f'GitHub verification unavailable ({type(error).__name__}). Running selected checks.')
        run_id = None
    if run_id:
        source = f"{os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{run_id}"
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
            print(f'Reused matching checks from [workflow run {run_id}]({source}).', file=summary)
    with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
        print(f'key={key}', f'reused={str(run_id is not None).lower()}', sep='\n', file=output)


if __name__ == '__main__':
    main(*sys.argv[1:])
