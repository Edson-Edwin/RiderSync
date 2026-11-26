#!/usr/bin/env python3
"""Convert paths-filter matches to bounded test matrices (never shell code)."""
import json
import os

GO = ['platform', 'chat-service', 'event-service', 'gps-service', 'media-service',
      'notification-service', 'routing-service', 'websocket-service']
JAVA = ['auth-service', 'rental-service', 'ride-service']
FLAGS = ['browser_publication', 'frontend', 'python', 'hybrid', 'realtime', 'catalyst']


def plan(matches, full=False, gps_pending=False):
    selected = set(GO + JAVA + FLAGS if full else matches)
    if 'browser_publication' in selected:
        selected.add('hybrid')
    if gps_pending:
        selected.add('catalyst')
    return {**{key: str(key in selected).lower() for key in FLAGS},
            'go': json.dumps([key for key in GO if key in selected]),
            'java': json.dumps([key for key in JAVA if key in selected])}


if __name__ == '__main__':
    values = plan(json.loads(os.environ['MATCHED_FILTERS']), os.environ.get('FULL_RUN') == 'true',
                  os.environ.get('GPS_PENDING') == 'true')
    with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
        for key, value in values.items():
            output.write(f'{key}={value}\n')
