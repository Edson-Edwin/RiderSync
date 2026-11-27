"""Exercise the GitHub run/attempt evidence used by all three workflows."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

import reuse


class WorkflowReuseTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 11, 27, 12, tzinfo=timezone.utc)
        self.env = {
            'GITHUB_REF': 'refs/heads/main', 'GITHUB_EVENT_NAME': 'push',
            'GITHUB_REPOSITORY': 'owner/project', 'GITHUB_REPOSITORY_ID': '101',
            'GITHUB_SHA': 'a' * 40, 'GITHUB_RUN_ATTEMPT': '1',
        }
        self.key = reuse.selection_key({'android': True, 'ios': False})
        self.run = {
            'head_repository': {'id': 101}, 'head_sha': self.env['GITHUB_SHA'],
            'head_branch': 'microservices', 'status': 'completed', 'conclusion': 'success',
            'event': 'push', 'path': '.github/workflows/mobile-qa.yml',
            'created_at': self.now.isoformat(), 'run_attempt': 1, 'id': 31,
        }
        self.job = {
            'name': 'Mobile QA Ready', 'conclusion': 'success',
            'steps': [{'name': f'Verified selection {self.key}', 'conclusion': 'success'}],
        }

    def lookup(self):
        self.api = Mock(side_effect=[{'workflow_runs': [self.run]}, {'jobs': [self.job]}])
        return reuse.matching_run(self.env, 'mobile-qa.yml', 'Mobile QA Ready', self.key, self.now, self.api)

    def test_success_in_both_directions(self):
        for branch, peer in [('main', 'microservices'), ('microservices', 'main')]:
            self.env['GITHUB_REF'] = f'refs/heads/{branch}'
            self.run['head_branch'] = peer
            self.assertEqual(self.lookup(), 31)
            endpoints = [call.args[0] for call in self.api.call_args_list]
            self.assertIn(f'branch={peer}&event=push&head_sha=', endpoints[0])
            self.assertEqual(endpoints[1], 'repos/owner/project/actions/runs/31/attempts/1/jobs?per_page=100')

    def test_other_triggers_and_reruns_make_no_api_calls(self):
        cases = [('GITHUB_EVENT_NAME', event) for event in ('pull_request', 'schedule', 'workflow_dispatch')]
        cases += [('GITHUB_REF', 'refs/heads/develop'), ('GITHUB_RUN_ATTEMPT', '2')]
        for name, value in cases:
            with self.subTest(name=name, value=value), patch.dict(self.env, {name: value}):
                self.assertIsNone(self.lookup())
                self.api.assert_not_called()

    def test_candidate_must_be_recent_success_from_same_source(self):
        cases = [('head_sha', 'b' * 40), ('head_repository', {'id': 999}),
                 ('head_branch', 'main'), ('event', 'pull_request'), ('path', '.github/workflows/ci.yml'),
                 ('status', 'in_progress'), ('conclusion', 'failure'), ('conclusion', 'cancelled'),
                 ('run_attempt', 2), ('created_at', (self.now - timedelta(hours=3)).isoformat())]
        for name, value in cases:
            with self.subTest(name=name, value=value), patch.dict(self.run, {name: value}):
                self.assertIsNone(self.lookup())
                self.api.assert_called_once()

    def test_successful_gate_alone_is_insufficient(self):
        cases = [{'name': 'Another job'}, {'conclusion': 'failure'}, {'steps': []},
                 {'steps': [{'name': 'Verified selection wrong-plan', 'conclusion': 'success'}]}]
        for conclusion in ('skipped', 'failure', 'cancelled'):
            steps = deepcopy(self.job['steps'])
            steps[0]['conclusion'] = conclusion
            cases.append({'steps': steps})
        for change in cases:
            with self.subTest(change=change), patch.dict(self.job, change):
                self.assertIsNone(self.lookup())

    def test_key_normalizes_object_order_and_distinguishes_different_suites(self):
        self.assertEqual(self.key, reuse.selection_key({'ios': False, 'android': True}))
        self.assertNotEqual(self.key, reuse.selection_key({'ios': True, 'android': False}))
        with self.assertRaises(ValueError):
            reuse.selection_key({})

    def test_hit_records_original_run_and_outputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            output, summary = Path(tmp) / 'output', Path(tmp) / 'summary'
            env = {**self.env, 'CI_SELECTION': json.dumps({'android': True, 'ios': False}),
                   'GITHUB_OUTPUT': str(output), 'GITHUB_STEP_SUMMARY': str(summary),
                   'GITHUB_SERVER_URL': 'https://github.com'}
            responses = [{'workflow_runs': [self.run]}, {'jobs': [self.job]}]
            with (patch.dict(os.environ, env), patch.object(reuse, 'github_api', side_effect=responses),
                  patch.object(reuse, 'datetime', wraps=datetime) as clock):
                clock.now.return_value = self.now
                reuse.main('mobile-qa.yml', 'Mobile QA Ready')
            self.assertEqual(output.read_text().splitlines(), [f'key={self.key}', 'reused=true'])
            self.assertIn('https://github.com/owner/project/actions/runs/31', summary.read_text())

    def test_unavailable_or_missing_evidence_runs_checks(self):
        for failure in (subprocess.TimeoutExpired('gh', 10), subprocess.CalledProcessError(1, 'gh'),
                        {'workflow_runs': []}, {'workflow_runs': [{}]}):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as tmp:
                output = Path(tmp) / 'output'
                env = {**self.env, 'CI_SELECTION': json.dumps({'android': True, 'ios': False}),
                       'GITHUB_OUTPUT': str(output)}
                api = Mock(side_effect=failure) if isinstance(failure, Exception) else Mock(return_value=failure)
                with patch.dict(os.environ, env), patch.object(reuse, 'github_api', api):
                    reuse.main('mobile-qa.yml', 'Mobile QA Ready')
                self.assertEqual(output.read_text().splitlines(), [f'key={self.key}', 'reused=false'])
