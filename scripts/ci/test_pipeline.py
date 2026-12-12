import glob
import json
import os
from pathlib import Path
import unittest
import subprocess
import tempfile
import yaml
from plan import plan, GO, JAVA

ROOT = Path(__file__).resolve().parents[2]
FILTERS = yaml.safe_load((ROOT / '.github/ci-paths.yaml').read_text())


def selected(*paths):
    with tempfile.TemporaryDirectory() as directory:
        for path in paths:
            file = Path(directory, path)
            file.parent.mkdir(parents=True, exist_ok=True)
            file.touch()
        matches = []
        for key, patterns in FILTERS.items():
            included, excluded = set(), set()
            for pattern in patterns:
                files = glob.glob(pattern.lstrip('!'), root_dir=directory,
                                  recursive=True, include_hidden=True)
                (excluded if pattern.startswith('!') else included).update(files)
            if (included - excluded).intersection(paths):
                matches.append(key)
        return plan(matches)


class PipelineTests(unittest.TestCase):
    def test_pending_gps_release_survives_skipped_unrelated_tests(self):
        workflow = yaml.safe_load((ROOT / '.github/workflows/ci.yml').read_text())
        condition = workflow['jobs']['deploy-gps']['if']
        # GitHub's implicit success() propagates skipped transitive needs.
        # Override that behavior, while explicitly rejecting a failed CI gate.
        self.assertIn('always()', condition)
        self.assertIn("needs.ci-ready.result == 'success'", condition)
        self.assertIn("needs.changes.result == 'success'", condition)
        self.assertIn("needs.changes.outputs.catalyst == 'true'", condition)

    def test_gps_release_pushes_keep_branch_order(self):
        workflow = yaml.safe_load((ROOT / '.github/workflows/ci.yml').read_text())
        concurrency = workflow['concurrency']
        # Match the deployment switch used by deploy-gps. The SHA group is only
        # reachable when releases are disabled; main never cancels a running push.
        self.assertIn("vars.CATALYST_GPS_ENABLED != 'true' && github.event_name == 'push'", concurrency['group'])
        self.assertIn("(github.ref == 'refs/heads/main' || github.ref == 'refs/heads/microservices') && github.sha || github.ref", concurrency['group'])
        self.assertIn("github.ref != 'refs/heads/main' && (vars.CATALYST_GPS_ENABLED == 'true' ||", concurrency['cancel-in-progress'])
        self.assertIn("github.event_name != 'push' || github.ref != 'refs/heads/microservices'", concurrency['cancel-in-progress'])

    def test_new_frontend_push_does_not_lose_pending_gps_release(self):
        result = plan(['frontend'], gps_pending=True)
        self.assertEqual(result['catalyst'], 'true')
        self.assertEqual(result['go'], '[]')
        self.assertEqual(result['java'], '[]')
        self.assertEqual(plan(['frontend'])['catalyst'], 'false')

    def test_browser_publication_reuses_hybrid_and_skips_unrelated_changes(self):
        for path in ['frontend/scripts/browser-publication.cjs', 'frontend/src/api.js',
                     'frontend/src/lib/ridePublication.js', 'frontend/package-lock.json',
                     'services/ride-service/src/main/java/com/ridersync/rides/service/PublicationIntent.java',
                     'services/ride-service/src/main/resources/db/migration/V50__ride_publication_receipts.sql',
                     'tests/render/smoke.py', 'tests/render/publication_recovery.py']:
            with self.subTest(path=path):
                result = selected(path)
                self.assertEqual(result['browser_publication'], 'true')
                self.assertEqual(result['hybrid'], 'true')
        for path in ['docs/guide.md', 'frontend/src/components/AuthModal.jsx', 'services/gps-service/grid.go']:
            self.assertEqual(selected(path)['browser_publication'], 'false')
        self.assertEqual(plan([], full=True)['browser_publication'], 'true')

    def test_frontend_does_not_build_backend(self):
        result = selected('frontend/src/components/AuthModal.jsx')
        self.assertEqual(result['frontend'], 'true')
        self.assertEqual(result['go'], '[]')
        self.assertEqual(result['java'], '[]')
        self.assertEqual(result['hybrid'], 'false')
        self.assertEqual(result['catalyst'], 'false')

    def test_frontend_unit_changes_use_one_runner_and_mixed_changes_keep_both_browsers(self):
        unit = 'frontend/src/hooks/__tests__/useRideChat.test.jsx'
        cases = [
            ([unit], ['unit']),
            (['frontend/src/lib/phoneNumber.test.js'], ['unit']),
            (['frontend/src/setupTests.js', 'docs/HOSTING_STEP_BY_STEP.md'], ['unit']),
            ([unit, 'frontend/src/api.js'], ['chromium', 'webkit-mobile']),
            (['frontend/package-lock.json'], ['chromium', 'webkit-mobile']),
            (['frontend/e2e/fixtures/test.js'], ['chromium', 'webkit-mobile']),
            (['frontend/playwright.config.js'], ['chromium', 'webkit-mobile']),
            (['.github/ci-paths.yaml'], ['chromium', 'webkit-mobile']),
            (['docs/guide.md'], []),
        ]
        for paths, expected in cases:
            with self.subTest(paths=paths):
                result = selected(*paths)
                self.assertEqual(json.loads(result['frontend_projects']), expected)
                self.assertEqual('test-frontend' in json.loads(result['required']), bool(expected))
        self.assertEqual(json.loads(plan([], full=True)['frontend_projects']), ['chromium', 'webkit-mobile'])

    def test_auth_change_tests_auth_and_hybrid(self):
        result = selected('services/auth-service/src/main/AuthService.java')
        self.assertEqual(json.loads(result['java']), ['auth-service'])
        self.assertEqual(result['hybrid'], 'true')
        self.assertEqual(result['go'], '[]')
        self.assertEqual(result['catalyst'], 'false')

    def test_shared_go_change_covers_dependents(self):
        result = selected('services/platform/kafka.go')
        dependents = [service for service in GO if 'github.com/ridersync/platform' in
                      (ROOT / 'services' / service / 'go.mod').read_text()]
        self.assertEqual(json.loads(result['go']), dependents)
        for key in ['hybrid', 'realtime', 'catalyst']:
            self.assertEqual(result[key], 'true')

    def test_changes_to_selection_get_full_validation(self):
        for path in ['.github/workflows/ci.yml', '.github/ci-paths.yaml',
                     'scripts/ci/plan.py', 'scripts/ci/reuse.py']:
            self.assertEqual(selected(path), plan([], full=True))

    def test_shared_inputs_select_their_consumers(self):
        cases = {
            'deploy/identity/init-keys.sh': ['pipeline'],
            'tests/render/database_access.py': ['hybrid'],
            'tests/render/runtime_access.sql': ['hybrid'],
            'DB/runtime-access.sql': ['hybrid'],
            'DB/local-logins.sh': ['hybrid'],
            'docker-compose.yml': ['hybrid'],
            'scripts/ci/download-go-modules.sh': ['all-go', 'pipeline'],
            'go.work.sum': ['all-go', 'catalyst'],
            'scripts/ci/maven-central-mirror.xml': ['all-java', 'pipeline', 'hybrid'],
            'docker-bake.ci.hcl': ['hybrid', 'realtime'],
            '.dockerignore': ['hybrid', 'realtime', 'catalyst'],
            'scripts/ci/test_pipeline.py': ['pipeline'],
            '.github/workflows/mobile-qa.yml': ['pipeline'],
            'deploy/catalyst/ci/cli.cjs': ['catalyst', 'pipeline'],
            'services/ride-service/src/main/resources/db/migration/V2.sql':
                ['auth-service', 'ride-service', 'hybrid'],
        }
        for path, expected in cases.items():
            with self.subTest(path=path):
                self.assertEqual(selected(path), plan(expected))
        self.assertEqual(json.loads(selected('scripts/ci/download-go-modules.sh')['go']), GO)
        self.assertEqual(json.loads(selected('pom.xml')['java']), JAVA)

    def test_service_tests_skip_deployment_and_keep_mixed_changes_covered(self):
        gps_test = 'services/gps-service/grid_test.go'
        self.assertEqual(selected(gps_test), plan(['gps-service']))
        self.assertEqual(selected('services/platform/kafka_test.go'), plan(['platform']))
        self.assertEqual(selected('services/auth-service/src/test/java/AccountTest.java'),
                         plan(['auth-service']))
        self.assertEqual(selected('services/gps-service/AGENTS.md'), plan([]))
        self.assertEqual(selected(gps_test, 'services/gps-service/grid.go'),
                         plan(['gps-service', 'hybrid', 'realtime', 'catalyst']))
        workflow = yaml.safe_load((ROOT / '.github/workflows/ci.yml').read_text())
        for step in workflow['jobs']['changes']['steps']:
            if step.get('with', {}).get('filters') == '.github/ci-paths.yaml':
                self.assertEqual(step['with']['predicate-quantifier'], 'some-with-excludes')

    def test_docs_skip_expensive_jobs_and_manual_runs_test_all(self):
        self.assertEqual(selected('docs/HOSTING_STEP_BY_STEP.md'), plan([]))
        self.assertEqual(json.loads(plan([], full=True)['go']), GO)
        self.assertEqual(json.loads(plan([], full=True)['java']), JAVA)

    def test_ready_rejects_failed_missing_or_unexpectedly_skipped_work(self):
        gate = yaml.safe_load((ROOT / '.github/workflows/ci.yml').read_text())['jobs']['ci-ready']
        all_jobs = set(gate['needs'])
        self.assertEqual(set(json.loads(plan([], full=True)['required'])), all_jobs - {'changes'})
        outputs = selected('services/ai-service/main.py')
        needs = {name: {'result': 'skipped'} for name in all_jobs}
        needs['changes'] = {'result': 'success', 'outputs': outputs}
        for status in ['success', 'failure', 'skipped', 'cancelled', 'missing']:
            with self.subTest(status=status):
                if status == 'missing':
                    del needs['test-python']
                else:
                    needs['test-python'] = {'result': status}
                result = subprocess.run(['bash', '-ec', gate['steps'][0]['run']],
                                        env={**os.environ, 'RESULTS': json.dumps(needs)},
                                        capture_output=True)
                self.assertEqual(result.returncode == 0, status == 'success', result.stderr)

    def test_cross_branch_proof_covers_only_the_selected_tests(self):
        def emitted_selection(filters, gps_pending=False):
            with tempfile.TemporaryDirectory() as directory:
                output = Path(directory, 'output')
                subprocess.run(['python3', str(ROOT / 'scripts/ci/plan.py')], check=True, env={
                    **os.environ, 'MATCHED_FILTERS': json.dumps(filters), 'FULL_RUN': 'false',
                    'GPS_PENDING': str(gps_pending).lower(), 'GITHUB_OUTPUT': str(output)})
                values = dict(line.split('=', 1) for line in output.read_text().splitlines())
                return json.loads(values['test_selection'])

        current = emitted_selection(['frontend-unit'])
        self.assertEqual(current, {key: value for key, value in plan(['frontend-unit']).items()
                                   if key != 'catalyst'})
        self.assertEqual(current, emitted_selection(['frontend-unit'], gps_pending=True))
        self.assertNotEqual(current, emitted_selection(['frontend']))
        self.assertNotEqual(emitted_selection(['hybrid']), emitted_selection(['browser_publication']))
        self.assertNotEqual(emitted_selection(['gps-service']), emitted_selection(['chat-service']))

    def test_reused_ci_checks_must_be_skipped_and_cannot_issue_a_new_proof(self):
        jobs = yaml.safe_load((ROOT / '.github/workflows/ci.yml').read_text())['jobs']
        gate = jobs['ci-ready']
        selected_jobs = set(gate['needs']) - {'changes'}
        for job_id in selected_jobs:
            self.assertIn("needs.changes.outputs.reused != 'true'", jobs[job_id]['if'])
        self.assertNotIn('reused', jobs['deploy-gps']['if'])
        marker = gate['steps'][-1]
        self.assertEqual(marker['name'], 'Verified selection ${{ needs.changes.outputs.selection_key }}')
        self.assertIn("needs.changes.outputs.reused == 'false'", marker['if'])
        self.assertIn("github.run_attempt == '1'", marker['if'])
        needs = {job_id: {'result': 'skipped'} for job_id in selected_jobs}
        needs['changes'] = {'result': 'success', 'outputs': {**plan(['python']), 'reused': 'true'}}
        for changes, test, expected in [('success', 'skipped', True), ('failure', 'skipped', False),
                                        ('success', 'failure', False), ('success', 'cancelled', False),
                                        ('success', 'missing', False)]:
            with self.subTest(changes=changes, test=test):
                needs['changes']['result'] = changes
                if test == 'missing':
                    del needs['test-python']
                else:
                    needs['test-python']['result'] = test
                result = subprocess.run(['bash', '-ec', gate['steps'][0]['run']],
                                        env={**os.environ, 'RESULTS': json.dumps(needs)},
                                        capture_output=True)
                self.assertEqual(result.returncode == 0, expected, result.stderr)

    def test_catalyst_token_stays_in_the_deployment_environment(self):
        workflow = yaml.safe_load((ROOT / '.github/workflows/ci.yml').read_text())
        deploy = workflow['jobs']['deploy-gps']
        self.assertEqual(deploy['environment'], 'catalyst-development')
        self.assertNotIn('secrets', deploy)
        self.assertIn('ci-ready', deploy['needs'])
        for job_name, job in workflow['jobs'].items():
            if job_name != 'deploy-gps':
                self.assertNotIn('secrets.CATALYST_TOKEN', str(job))
        self.assertFalse((ROOT / '.github/workflows/catalyst-gps.yml').exists())

    def test_catalyst_exports_to_the_archive_consumed_by_the_upload(self):
        workflow = yaml.safe_load((ROOT / '.github/workflows/ci.yml').read_text())
        steps = {s.get('name'): s for s in workflow['jobs']['deploy-gps']['steps']}
        prepare = steps['Prepare the Catalyst package directory']
        build = steps['Build the GPS release archive']['with']
        upload = steps['Upload GPS to Catalyst Development']
        archive = Path(upload['working-directory'], 'ridersync-gps.tar')
        self.assertEqual(build['outputs'], f'type=oci,dest={archive}')
        self.assertEqual(build['platforms'], 'linux/amd64')
        self.assertIn(f'--source docker-archive://{archive.name}', upload['run'])
        with tempfile.TemporaryDirectory() as directory:
            subprocess.run(['bash', '-euc', prepare['run']], cwd=directory, check=True)
            config = Path(directory, archive.parent, 'catalyst.json')
            self.assertEqual(json.loads(config.read_text()), {})

    def test_cloud_runner_and_actions_are_pinned(self):
        for path in (ROOT / '.github/workflows').glob('*.yml'):
            workflow = yaml.safe_load(path.read_text())
            for job_id, job in workflow['jobs'].items():
                if 'runs-on' in job:
                    if path.name == 'ci.yml' and job_id == 'test-frontend':
                        self.assertEqual(job['runs-on'],
                                         "${{ matrix.project == 'webkit-mobile' && 'macos-15' || 'ubuntu-24.04' }}")
                        self.assertEqual(job['strategy']['matrix']['project'],
                                         '${{ fromJSON(needs.changes.outputs.frontend_projects) }}')
                    elif path.name == 'mobile-qa.yml' and job_id == 'ios':
                        self.assertEqual(job['runs-on'], 'macos-26')
                    else:
                        self.assertEqual(job['runs-on'], 'ubuntu-24.04')
                for step in job.get('steps', []):
                    if 'uses' in step:
                        self.assertRegex(step['uses'], r'^[\w/-]+@[0-9a-f]{40}$')

    def test_change_detection_has_history_without_saved_credentials(self):
        workflow = yaml.safe_load((ROOT / '.github/workflows/ci.yml').read_text())
        checkout = workflow['jobs']['changes']['steps'][0]['with']
        self.assertEqual(checkout['fetch-depth'], "${{ github.event_name == 'push' && '0' || '1' }}")
        self.assertEqual(set(checkout['sparse-checkout'].splitlines()), {
            '/.github/ci-paths.yaml', '/scripts/ci/plan.py', '/scripts/ci/reuse.py'})
        self.assertFalse(checkout['persist-credentials'])

    def test_no_laptop_or_registry_publish_in_workflows(self):
        for path in (ROOT / '.github/workflows').glob('*.yml'):
            text = path.read_text()
            for forbidden in ['runs-on: self-hosted', '/opt/ridersync', 'packages: write', 'docker compose']:
                self.assertNotIn(forbidden, text, str(path))
        self.assertFalse((ROOT / '.github/workflows/cd.yml').exists())

    def test_render_filters_cover_service_and_shared_code(self):
        for filename in ['render.hybrid.yaml', 'render.hybrid.production.yaml']:
            for service in yaml.safe_load((ROOT / filename).read_text())['services']:
                self.assertEqual(service['autoDeployTrigger'], 'checksPass')
                directory = service['dockerfilePath'].split('/')[2]
                paths = service['buildFilter']['paths']
                self.assertIn('services/' + directory + '/**', paths)
                if service['dockerContext'] == '.':
                    self.assertIn('services/platform/**', paths)


if __name__ == '__main__':
    unittest.main()
