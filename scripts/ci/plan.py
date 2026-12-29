#!/usr/bin/env python3
"""Convert paths-filter matches to bounded test matrices (never shell code)."""
import json
import os

GO = ['platform', 'chat-service', 'event-service', 'gps-service', 'media-service',
      'notification-service', 'routing-service', 'websocket-service',
      'auth-service/go', 'ride-service/go', 'rental-service/go']
JAVA = ['auth-service', 'rental-service', 'ride-service']
FLAGS = ['browser_publication', 'frontend', 'python', 'hybrid', 'realtime', 'catalyst', 'pipeline', 'images']
JOBS = {'frontend': 'test-frontend', 'python': 'test-python', 'go': 'test-go',
        'java': 'test-java', 'hybrid': 'test-hybrid-deployment',
        'realtime': 'test-realtime-deployment', 'pipeline': 'test-pipeline'}
ALL = set(GO + JAVA + FLAGS)


def plan(matches, full=False, manual=False, release_changes=()):
    selected = set(ALL if full or manual else matches)
    # The release baseline determines whether GPS needs publishing. The CI baseline
    # determines ordinary test selection; older unrelated changes already passed CI.
    deploy = release_changes is None or 'catalyst' in release_changes
    if deploy:
        # The GPS image builds only these two Go modules.
        selected.update(['catalyst', 'gps-service', 'platform', 'hybrid', 'realtime', 'pipeline'])
    else:
        selected.discard('catalyst')
    if not manual:
        selected.discard('browser_publication')
        if not deploy:
            selected.difference_update(['hybrid', 'realtime'])
    if 'all-go' in selected:
        selected.update(GO)
    if 'all-java' in selected:
        selected.update(JAVA)
    projects = []
    if 'frontend' in selected:
        projects = ['chromium', 'webkit-mobile'] if manual else ['unit']
    go = [key for key in GO if key in selected]
    java = [key for key in JAVA if key in selected]
    if go:
        selected.add('go')
    if java:
        selected.add('java')
    return {**{key: str(key in selected).lower() for key in FLAGS},
            'frontend_projects': json.dumps(projects),
            'go': json.dumps(go), 'java': json.dumps(java),
            'required': json.dumps([job for key, job in JOBS.items() if key in selected])}


if __name__ == '__main__':
    values = plan(json.loads(os.environ['MATCHED_FILTERS']), os.environ.get('FULL_RUN') == 'true',
                  os.environ.get('MANUAL') == 'true', json.loads(os.environ['RELEASE_FILTERS']))
    # GPS deployment belongs to main and is evaluated independently after CI Ready.
    values['test_selection'] = json.dumps({key: value for key, value in values.items()
                                           if key != 'catalyst'}, sort_keys=True)
    with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
        for key, value in values.items():
            output.write(f'{key}={value}\n')
