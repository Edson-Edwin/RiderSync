"""Exercise mobile workflow path selection and its final required check."""
import fnmatch
import os
from pathlib import Path
import subprocess
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = yaml.safe_load((ROOT / '.github/workflows/mobile-qa.yml').read_text())
FILTERS = yaml.safe_load((ROOT / '.github/mobile-ci-paths.yaml').read_text())
QUALITY_CHECKS = {'unit', 'visual', 'package'}


def selected_lanes(*files):
    lanes = set()
    for key, rules in FILTERS.items():
        includes = [p for p in rules if not p.startswith('!')]
        excludes = [p[1:] for p in rules if p.startswith('!')]
        for path in files:
            if (any(fnmatch.fnmatchcase(path, p) for p in includes)
                    and not any(fnmatch.fnmatchcase(path, p) for p in excludes)):
                lanes.add(key)
                break
    if 'shared' in lanes:
        lanes.remove('shared')
        lanes.update(QUALITY_CHECKS | {'android'})
    return lanes


class MobileSelectionTests(unittest.TestCase):
    def test_inputs_select_the_lanes_that_use_them(self):
        cases = {
            'mobile/lib/example.dart': QUALITY_CHECKS | {'android', 'ios'},
            'mobile/pubspec.lock': QUALITY_CHECKS | {'android', 'ios'},
            'mobile/integration_test/app_flows_test.dart': QUALITY_CHECKS | {'android'},
            'mobile/ios/Runner/Info.plist': {'ios'},
            'mobile/android/app/build.gradle.kts': QUALITY_CHECKS | {'android'},
            'mobile/tool/ios_simulator.py': {'ios', 'unit'},
            'mobile/integration_test/ios_smoke_test.dart': {'ios', 'unit'},
            'mobile/test_support/iphone_offline_journey.dart': {'ios', 'unit'},
            'mobile/test/login_test.dart': {'unit'},
            'mobile/test/goldens/login.png': {'unit'},
            'mobile/tool/probes/nested.dart': {'unit'},
            'mobile/tool/start_ci_emulator.sh': {'android'},
            'frontend/package-lock.json': {'visual'},
            'mobile/web/index.html': {'visual'},
            'mobile/tool/browser_smoke.cjs': {'visual'},
            'services/rental-service/src/Booking.java': {'android'},
            'services/platform/storage.go': {'android'},
            'services/gps-service/grid_test.go': set(),
            'services/rental-service/src/test/java/BookingTest.java': set(),
            'services/chat-service/AGENTS.md': set(),
            '.dockerignore': {'android'},
            'docker-bake.ci.hcl': {'android'},
            'scripts/ci/maven-central-mirror.xml': {'android'},
            'scripts/ci/reuse.py': QUALITY_CHECKS | {'android', 'ios'},
            '.github/mobile-ci-paths.yaml': QUALITY_CHECKS | {'android', 'ios'},
            'mobile/QA.md': set(),
            'services/ai-service/app.py': set(),
            'docs/guide.md': set(),
        }
        for path, expected in cases.items():
            with self.subTest(path=path):
                self.assertEqual(selected_lanes(path), expected)

        self.assertEqual(selected_lanes('services/gps-service/grid_test.go',
                                        'services/gps-service/grid.go'), {'android'})
        self.assertEqual(selected_lanes('mobile/test/login_test.dart', 'mobile/web/index.html'),
                         {'unit', 'visual'})

    def test_quality_commands_and_toolchains_follow_selected_checks(self):
        jobs = WORKFLOW['jobs']
        outputs = jobs['changes']['outputs']
        all_quality = "steps.filter.outcome == 'skipped' || steps.filter.outputs.shared == 'true'"
        self.assertEqual(outputs['all_quality'], '${{ ' + all_quality + ' }}')
        self.assertEqual(outputs['quality'], '${{ ' + all_quality +
                         " || steps.filter.outputs.unit == 'true' || steps.filter.outputs.visual == 'true' }}")
        for lane in ('unit', 'visual'):
            self.assertEqual(outputs[lane], '${{ steps.filter.outputs.' + lane + ' }}')

        job = jobs['quality']
        self.assertEqual(job['if'], "needs.changes.outputs.quality == 'true' && needs.changes.outputs.reused != 'true'")
        full = "needs.changes.outputs.all_quality == 'true'"
        unit = full + " || needs.changes.outputs.unit == 'true'"
        visual = full + " || needs.changes.outputs.visual == 'true'"
        guards = {step.get('run', step.get('uses', '')).split('@')[0]: step.get('if')
                  for step in job['steps']}
        self.assertEqual(guards['python3 mobile/tool/qa.py unit'], unit)
        self.assertEqual(guards['python3 mobile/tool/qa.py visual --install-browser-deps'], visual)
        self.assertEqual(guards['python3 mobile/tool/qa.py package'], full)
        self.assertEqual(guards['actions/setup-node'], visual)
        self.assertEqual(guards['actions/setup-java'], full)
        self.assertEqual(next(s['if'] for s in job['steps'] if s.get('name') == 'Android SDK licenses'), full)

    def test_events_use_the_selector_and_keep_full_coverage(self):
        events = yaml.load((ROOT / '.github/workflows/mobile-qa.yml').read_text(),
                           Loader=yaml.BaseLoader)['on']
        self.assertFalse(events['pull_request'])
        self.assertNotIn('paths', events['push'])
        changes = WORKFLOW['jobs']['changes']
        self.assertIn('changed_files > 0', changes['env']['USE_PR_FILES'])
        self.assertIn('changed_files < 3000', changes['env']['USE_PR_FILES'])
        path_filter = next(step for step in changes['steps'] if step.get('id') == 'filter')
        self.assertIn("env.USE_PR_FILES == 'true'", path_filter['if'])
        self.assertEqual(path_filter['with']['predicate-quantifier'], 'some-with-excludes')
        for lane in ('quality', 'android', 'ios'):
            self.assertIn("steps.filter.outcome == 'skipped'", changes['outputs'][lane])
        self.assertIn('schedule', events)
        self.assertIn('workflow_dispatch', events)
        group = WORKFLOW['concurrency']['group']
        self.assertIn('github.event_name', group)
        self.assertIn('github.ref', group)
        ios = WORKFLOW['jobs']['ios']
        self.assertIn("needs.changes.outputs.ios == 'true'", ios['if'])
        self.assertIn("needs.changes.outputs.reused != 'true' || github.ref == format('refs/heads/{0}', github.event.repository.default_branch)", ios['if'])
        self.assertEqual(ios['runs-on'], 'macos-26')
        self.assertNotIn('strategy', ios)
        self.assertEqual(ios['env']['EXTENDED'], "${{ github.event_name == 'schedule' || github.event_name == 'workflow_dispatch' }}")
        self.assertEqual(WORKFLOW['permissions'], {'contents': 'read'})
        self.assertNotIn('environment', ios)
        self.assertEqual(WORKFLOW['jobs']['android']['strategy']['matrix']['api'], [31, 35])

    def test_ready_runner_is_skipped_only_for_a_confirmed_empty_plan(self):
        condition = WORKFLOW['jobs']['ready']['if']
        prefix = 'always() && !('
        self.assertTrue(condition.startswith(prefix) and condition.endswith(')'))
        terms = condition[len(prefix):-1].split(' && ')
        self.assertCountEqual(terms, [
            "needs.changes.result == 'success'",
            "needs.changes.outputs.quality == 'false'", "needs.quality.result == 'skipped'",
            "needs.changes.outputs.android == 'false'", "needs.android.result == 'skipped'",
            "needs.changes.outputs.ios == 'false'", "needs.ios.result == 'skipped'",
        ])

    def test_ready_requires_success_for_selected_lanes(self):
        job = WORKFLOW['jobs']['ready']
        self.assertEqual(set(job['needs']), {'changes', 'quality', 'android', 'ios'})
        gate = job['steps'][0]['run']
        for selection, quality, android, quality_result, android_result, passed in [
            ('success', 'true', 'true', 'success', 'success', True),
            ('success', 'false', 'true', 'skipped', 'success', True),
            ('success', 'true', 'false', 'success', 'skipped', True),
            ('success', 'false', 'false', 'skipped', 'skipped', True),
            ('success', 'true', 'false', 'skipped', 'skipped', False),
            ('success', 'false', 'true', 'skipped', 'cancelled', False),
            ('success', 'true', 'true', 'failure', 'success', False),
            ('failure', '', '', 'skipped', 'skipped', False),
            ('success', '', '', 'skipped', 'skipped', False),
        ]:
            with self.subTest(selection=selection, quality=quality, android=android,
                              quality_result=quality_result, android_result=android_result):
                env = dict(os.environ, SELECTION_RESULT=selection, QUALITY=quality,
                           ANDROID=android, QUALITY_RESULT=quality_result, ANDROID_RESULT=android_result,
                           IOS='false', IOS_RESULT='skipped')
                result = subprocess.run(['bash', '-ec', gate], env=env, capture_output=True)
                self.assertEqual(result.returncode == 0, passed, result.stderr)

    def test_reuse_checks_cover_selected_suites_and_record_direct_success_only(self):
        jobs = WORKFLOW['jobs']
        selector = jobs['changes']
        reuse = next(step for step in selector['steps'] if step.get('id') == 'reuse')
        self.assertIn("env.MIRRORED_PUSH == 'true'", reuse['if'])
        self.assertIn("steps.filter.outcome", reuse['env']['CI_SELECTION'])
        for lane in FILTERS:
            self.assertIn(f"steps.filter.outputs.{lane} == 'true'", reuse['env']['CI_SELECTION'])
        self.assertEqual(reuse['run'], "python3 scripts/ci/reuse.py mobile-qa.yml 'Mobile QA Ready'")
        checkout = next(step for step in selector['steps'] if 'checkout@' in step.get('uses', ''))
        self.assertIn('/scripts/ci/reuse.py', checkout['with']['sparse-checkout'])
        self.assertIn("env.MIRRORED_PUSH == 'true'", checkout['if'])
        self.assertEqual(selector['outputs']['selection_key'], '${{ steps.reuse.outputs.key }}')
        self.assertEqual(selector['outputs']['reused'], '${{ steps.reuse.outputs.reused }}')
        for lane in ('quality', 'android', 'ios'):
            self.assertIn("needs.changes.outputs.reused != 'true'", jobs[lane]['if'])
        self.assertIn('github.sha', WORKFLOW['concurrency']['group'])
        self.assertEqual(WORKFLOW['concurrency']['cancel-in-progress'],
                         "${{ !(" + selector['env']['MIRRORED_PUSH'][4:-3] + ") }}")
        gate, receipt = jobs['ready']['steps']
        self.assertEqual(receipt['name'], 'Verified selection ${{ needs.changes.outputs.selection_key }}')
        self.assertEqual(receipt['if'], "needs.changes.outputs.selection_key != '' && needs.changes.outputs.reused == 'false'")

        for default_branch, ios_selected, ios_result, android_result, expected in [
            ('false', 'true', 'skipped', 'skipped', True),
            ('true', 'true', 'success', 'skipped', True),
            ('true', 'false', 'skipped', 'skipped', True),
            ('true', 'true', 'skipped', 'skipped', False),
            ('true', 'true', 'failure', 'skipped', False),
            ('false', 'true', 'skipped', 'failure', False),
        ]:
            with self.subTest(default=default_branch, ios=ios_result, android=android_result):
                env = dict(os.environ, SELECTION_RESULT='success', REUSED='true', QUALITY='true',
                           ANDROID='true', IOS=ios_selected, QUALITY_RESULT='skipped',
                           ANDROID_RESULT=android_result, IOS_RESULT=ios_result, DEFAULT_BRANCH=default_branch)
                result = subprocess.run(['bash', '-ec', gate['run']], env=env, capture_output=True)
                self.assertEqual(result.returncode == 0, expected, result.stderr)

    def test_ios_gate_propagates_failure_cancellation_and_bad_selection(self):
        gate = WORKFLOW['jobs']['ready']['steps'][0]['run']
        for selected, outcome, passed in [
            ('true', 'success', True), ('true', 'failure', False),
            ('true', 'cancelled', False), ('true', 'skipped', False),
            ('false', 'skipped', True), ('false', 'success', False), ('', 'skipped', False)
        ]:
            with self.subTest(selected=selected, outcome=outcome):
                env = dict(os.environ, SELECTION_RESULT='success', QUALITY='false',
                           ANDROID='false', QUALITY_RESULT='skipped', ANDROID_RESULT='skipped',
                           IOS=selected, IOS_RESULT=outcome)
                result = subprocess.run(['bash', '-ec', gate], env=env, capture_output=True)
                self.assertEqual(result.returncode == 0, passed, result.stderr)
