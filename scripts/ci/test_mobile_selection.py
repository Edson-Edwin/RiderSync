"""Exercise mobile workflow path selection, manual coverage and the required check."""
import fnmatch
import os
from pathlib import Path
import subprocess
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW_PATH = ROOT / '.github/workflows/mobile-qa.yml'
WORKFLOW = yaml.safe_load(WORKFLOW_PATH.read_text())
JOBS = WORKFLOW['jobs']
FILTERS = yaml.safe_load((ROOT / '.github/mobile-ci-paths.yaml').read_text())


def selected_checks(*files):
    return {lane for lane, patterns in FILTERS.items()
            if any(fnmatch.fnmatchcase(path, pattern) for path in files for pattern in patterns)}


class MobileSelectionTests(unittest.TestCase):
    def test_push_and_pr_select_only_relevant_fast_checks(self):
        cases = {
            'mobile/lib/example.dart': {'unit'},
            'mobile/pubspec.lock': {'unit'},
            'mobile/integration_test/app_flows_test.dart': {'unit'},
            'mobile/integration_test/ios_smoke_test.dart': {'unit'},
            'mobile/test_support/iphone_offline_journey.dart': {'unit'},
            'mobile/test/login_test.dart': {'unit'},
            'mobile/test/goldens/login.png': {'unit'},
            'mobile/tool/probes/nested.dart': {'unit', 'tools'},
            'mobile/ios/Runner/Info.plist': {'tools'},
            'mobile/android/app/build.gradle.kts': {'tools'},
            'mobile/tool/test_backend_smoke.py': {'tools'},
            'mobile/tool/ios_simulator.py': {'tools'},
            'mobile/tool/start_ci_emulator.sh': {'tools'},
            'mobile/tool/browser_smoke.cjs': {'tools'},
            'tests/render/smoke.py': {'tools'},
            'scripts/ci/reuse.py': {'tools'},
            '.github/workflows/mobile-qa.yml': {'tools'},
            '.github/mobile-ci-paths.yaml': {'tools'},
            'frontend/package-lock.json': set(),
            'services/rental-service/src/Booking.java': set(),
            'mobile/QA.md': set(),
        }
        for filename, expected in cases.items():
            with self.subTest(filename=filename):
                self.assertEqual(selected_checks(filename), expected)
        self.assertEqual(selected_checks('mobile/lib/example.dart', 'mobile/tool/qa.py'), {'unit', 'tools'})

    def test_selection_fallback_runs_all_fast_checks_and_full_is_dispatch_only(self):
        events = yaml.load(WORKFLOW_PATH.read_text(), Loader=yaml.BaseLoader)['on']
        self.assertEqual(set(events), {'push', 'pull_request', 'workflow_dispatch'})
        self.assertFalse(events['pull_request'])
        self.assertNotIn('paths', events['push'])
        selector = JOBS['changes']
        self.assertIn('changed_files > 0', selector['env']['USE_PR_FILES'])
        self.assertIn('changed_files < 3000', selector['env']['USE_PR_FILES'])
        select = next(s for s in selector['steps'] if s.get('id') == 'filter')
        self.assertEqual(select['if'], "env.USE_PR_FILES == 'true' || steps.compare.outputs.sha != ''")
        self.assertEqual(select['with']['filters'], '.github/mobile-ci-paths.yaml')
        outputs = selector['outputs']
        self.assertEqual(outputs['full'], "${{ github.event_name == 'workflow_dispatch' }}")
        for check in FILTERS:
            self.assertEqual(outputs[check],
                             "${{ steps.filter.outcome == 'skipped' || steps.filter.outputs." + check + " == 'true' }}")
        self.assertEqual(outputs['quality'], "${{ steps.filter.outcome == 'skipped' || "
                         "steps.filter.outputs.unit == 'true' || steps.filter.outputs.tools == 'true' }}")
        self.assertEqual(WORKFLOW['permissions'], {'contents': 'read'})

    def test_toolchain_and_evidence_costs_follow_selected_work(self):
        job = JOBS['quality']
        self.assertEqual(job['if'], "needs.changes.outputs.quality == 'true' && needs.changes.outputs.reused != 'true'")
        unit = "needs.changes.outputs.unit == 'true'"
        full = "needs.changes.outputs.full == 'true'"
        steps = job['steps']
        sdk = next(s for s in steps if s.get('with', {}).get('repository') == 'flutter/flutter')
        self.assertEqual(sdk['if'], unit)
        self.assertEqual(sdk['with']['ref'], '${{ env.FLUTTER_REVISION }}')
        self.assertRegex(WORKFLOW['env']['FLUTTER_REVISION'], r'^[0-9a-f]{40}$')
        guards = {s.get('run', s.get('uses', '')).split('@')[0]: s.get('if') for s in steps}
        self.assertEqual(guards['python3 mobile/tool/qa.py unit'], unit)
        self.assertEqual(guards["python3 -m unittest discover -s mobile/tool -p 'test_*.py'"],
                         "needs.changes.outputs.tools == 'true' && needs.changes.outputs.unit != 'true'")
        for key in ['actions/setup-node', 'actions/setup-java', 'python3 mobile/tool/qa.py package',
                    'python3 mobile/tool/qa.py visual --install-browser-deps']:
            self.assertEqual(guards[key], full, key)
        upload = next(s for s in steps if 'actions/upload-artifact@' in s.get('uses', ''))
        self.assertEqual(upload['if'], "failure() || github.event_name == 'workflow_dispatch'")
        self.assertIn("== 'workflow_dispatch' && 14 || 3", upload['with']['retention-days'])
        self.assertIn('mobile/test/failures/**', upload['with']['path'])
        self.assertIn('app-arm64-v8a-release.apk', upload['with']['path'])

    def test_dispatch_preserves_devices_and_default_branch_native_locks(self):
        for lane in ('android', 'ios'):
            self.assertEqual(JOBS[lane]['if'], "needs.changes.outputs.full == 'true'")
        self.assertEqual(JOBS['android']['strategy']['matrix']['api'], [31, 35])
        self.assertFalse(JOBS['android']['strategy']['fail-fast'])
        ios = JOBS['ios']
        self.assertEqual(ios['runs-on'], 'macos-26')
        self.assertNotIn('environment', ios)
        self.assertTrue(any(s.get('run') == 'python3 mobile/tool/ios_simulator.py --extended' for s in ios['steps']))
        locks = next(s for s in ios['steps'] if 'Collect resolved native locks' in s.get('name', ''))
        self.assertEqual(locks['if'], "github.ref == format('refs/heads/{0}', github.event.repository.default_branch)")
        archive = next(s for s in ios['steps'] if 'actions/upload-artifact@' in s.get('uses', ''))
        for filename in ['Podfile.lock', 'Package.resolved']:
            self.assertIn(filename, locks['run'])
            self.assertIn(filename, archive['with']['path'])

    def test_ready_runner_is_skipped_only_for_confirmed_empty_success(self):
        ready = JOBS['ready']
        self.assertEqual(set(ready['needs']), {'changes', 'quality', 'android', 'ios'})
        self.assertEqual(ready['if'], "always() && !(needs.changes.result == 'success' && "
                         "needs.changes.outputs.quality == 'false' && needs.quality.result == 'skipped' && "
                         "needs.changes.outputs.full == 'false' && needs.android.result == 'skipped' && "
                         "needs.ios.result == 'skipped')")

    def test_ready_propagates_failed_or_missing_selected_work(self):
        gate = JOBS['ready']['steps'][0]
        for selection, quality, full, reused, results, passed in [
            ('success', 'true', 'false', '', ('success', 'skipped', 'skipped'), True),
            ('success', 'false', 'false', '', ('skipped', 'skipped', 'skipped'), True),
            ('success', 'true', 'false', '', ('skipped', 'skipped', 'skipped'), False),
            ('success', 'true', 'false', '', ('failure', 'skipped', 'skipped'), False),
            ('success', 'true', 'false', '', ('success', 'success', 'skipped'), False),
            ('success', 'true', 'true', '', ('success', 'success', 'success'), True),
            ('success', 'true', 'true', '', ('success', 'failure', 'success'), False),
            ('success', 'true', 'true', '', ('success', 'success', 'skipped'), False),
            ('success', 'true', 'true', '', ('cancelled', 'success', 'success'), False),
            ('success', 'true', 'false', 'true', ('skipped', 'skipped', 'skipped'), True),
            ('success', 'true', 'true', 'true', ('skipped', 'success', 'success'), False),
            ('failure', '', '', '', ('skipped', 'skipped', 'skipped'), False),
            ('success', '', '', '', ('skipped', 'skipped', 'skipped'), False),
        ]:
            with self.subTest(selection=selection, quality=quality, full=full, reused=reused, results=results):
                env = dict(os.environ, SELECTION_RESULT=selection, QUALITY=quality, FULL=full, REUSED=reused,
                           QUALITY_RESULT=results[0], ANDROID_RESULT=results[1], IOS_RESULT=results[2])
                outcome = subprocess.run(['bash', '-ec', gate['run']], env=env, capture_output=True)
                self.assertEqual(outcome.returncode == 0, passed, outcome.stderr)

    def test_mirrored_push_reuse_matches_work_and_requires_direct_evidence(self):
        selector = JOBS['changes']
        reuse = next(s for s in selector['steps'] if s.get('id') == 'reuse')
        self.assertIn("env.MIRRORED_PUSH == 'true'", reuse['if'])
        for lane in FILTERS:
            self.assertIn(JOBS['changes']['outputs'][lane], reuse['env']['CI_SELECTION'])
        self.assertEqual(reuse['run'], "python3 scripts/ci/reuse.py mobile-qa.yml 'Mobile QA Ready'")
        marker = JOBS['ready']['steps'][1]
        self.assertEqual(marker['name'], 'Verified selection ${{ needs.changes.outputs.selection_key }}')
        self.assertIn("needs.changes.outputs.reused == 'false'", marker['if'])
