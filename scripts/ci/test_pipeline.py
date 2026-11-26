import fnmatch
import json
from pathlib import Path
import unittest
import subprocess
import tempfile
import yaml
from plan import plan, GO, JAVA

ROOT = Path(__file__).resolve().parents[2]
FILTERS = yaml.safe_load((ROOT / '.github/ci-paths.yaml').read_text())


def selected(path):
    return plan([key for key, patterns in FILTERS.items()
                 if any(fnmatch.fnmatchcase(path, pattern) for pattern in patterns)])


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

    def test_auth_change_tests_auth_and_hybrid(self):
        result = selected('services/auth-service/src/main/AuthService.java')
        self.assertEqual(json.loads(result['java']), ['auth-service'])
        self.assertEqual(result['hybrid'], 'true')
        self.assertEqual(result['go'], '[]')
        self.assertEqual(result['catalyst'], 'false')

    def test_shared_go_change_covers_dependents(self):
        result = selected('services/platform/kafka.go')
        self.assertEqual(json.loads(result['go']), GO)
        for key in ['hybrid', 'realtime', 'catalyst']:
            self.assertEqual(result[key], 'true')

    def test_workflow_and_build_config_changes_get_full_validation(self):
        for path in ['.github/workflows/ci.yml', '.github/ci-paths.yaml',
                     'scripts/ci/download-go-modules.sh', 'docker-bake.ci.hcl']:
            result = selected(path)
            self.assertEqual(json.loads(result['go']), GO)
            self.assertEqual(json.loads(result['java']), JAVA)
            self.assertEqual(result['frontend'], 'true')
            self.assertEqual(result['hybrid'], 'true')

    def test_docs_skip_expensive_jobs_and_manual_runs_test_all(self):
        self.assertEqual(selected('docs/HOSTING_STEP_BY_STEP.md'), plan([]))
        self.assertEqual(json.loads(plan([], full=True)['go']), GO)
        self.assertEqual(json.loads(plan([], full=True)['java']), JAVA)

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

    def test_catalyst_packaging_creates_valid_project_json(self):
        workflow = yaml.safe_load((ROOT / '.github/workflows/ci.yml').read_text())
        step = next(step for step in workflow['jobs']['deploy-gps']['steps']
                    if step.get('name') == 'Package the tested revision')
        write_json = next(line for line in step['run'].splitlines() if line.startswith('printf '))
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'build/catalyst-gps'
            target.mkdir(parents=True)
            subprocess.run(['bash', '-euc', write_json], cwd=directory, check=True)
            self.assertEqual(json.loads((target / 'catalyst.json').read_text()), {})

    def test_cloud_runner_and_actions_are_pinned(self):
        for path in (ROOT / '.github/workflows').glob('*.yml'):
            workflow = yaml.safe_load(path.read_text())
            for job_id, job in workflow['jobs'].items():
                if 'runs-on' in job:
                    expected = '${{ matrix.os }}' if path.name == 'ci.yml' and job_id == 'test-frontend' else 'ubuntu-24.04'
                    self.assertEqual(job['runs-on'], expected)
                for step in job.get('steps', []):
                    if 'uses' in step:
                        self.assertRegex(step['uses'], r'^[\w/-]+@[0-9a-f]{40}$')

    def test_change_detection_has_history_without_saved_credentials(self):
        workflow = yaml.safe_load((ROOT / '.github/workflows/ci.yml').read_text())
        checkout = workflow['jobs']['changes']['steps'][0]['with']
        self.assertEqual(checkout['fetch-depth'], 0)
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
