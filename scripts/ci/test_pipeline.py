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
        for path in ['.github/workflows/ci.yml', '.github/ci-paths.yaml', 'scripts/ci/plan.py']:
            self.assertEqual(selected(path), plan([], full=True))

    def test_shared_inputs_select_their_consumers(self):
        cases = {
            'scripts/ci/download-go-modules.sh': ['all-go', 'all-java', 'pipeline'],
            'deploy/go-migration/SchemaMigration.java': ['all-java', 'hybrid', 'pipeline'],
            'tests/load/go_migration.py': ['pipeline'],
            'tests/load/websocket-load.js': ['realtime'],
            'tests/load/realtime_failover.py': ['realtime'],
            'tests/load/peak/main.go': ['realtime'],
            'tests/load/realtime_peak.py': ['realtime'],
            'go.work.sum': ['all-go', 'catalyst'],
            'scripts/ci/maven-central-mirror.xml': ['all-java', 'pipeline'],
            'docker-bake.ci.hcl': ['hybrid', 'realtime'],
            '.dockerignore': ['hybrid', 'realtime', 'catalyst'],
            'scripts/ci/test_pipeline.py': ['pipeline'],
            'scripts/live_scaling.py': ['pipeline'],
            'scripts/india_candidate.py': ['pipeline'],
            'scripts/testing/test_live_scaling.py': ['pipeline'],
            'scripts/testing/benchmark_stack.py': ['pipeline'],
            'scripts/testing/test_benchmark_stack.py': ['pipeline'],
            'scripts/testing/test_release_routes.py': ['pipeline'],
            '.github/workflows/mobile-qa.yml': ['pipeline'],
            'deploy/catalyst/ci/cli.cjs': ['catalyst', 'pipeline'],
            'services/auth-service/src/main/resources/db/migration/V51__active_session_identity.sql':
                ['auth-service', 'ride-service', 'hybrid'],
            'services/chat-service/account_erasure_v1.sql':
                ['auth-service', 'chat-service', 'realtime', 'hybrid'],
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
            '/.github/ci-paths.yaml', '/scripts/ci/plan.py'})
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
