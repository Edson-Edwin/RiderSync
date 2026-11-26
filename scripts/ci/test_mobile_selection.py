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
        return QUALITY_CHECKS | {'android'}
    if 'quality' in lanes:
        lanes.remove('quality')
        lanes.update(QUALITY_CHECKS)
    return lanes


class MobileSelectionTests(unittest.TestCase):
    def test_inputs_select_the_lanes_that_use_them(self):
        cases = {
            'mobile/lib/example.dart': QUALITY_CHECKS | {'android'},
            'mobile/pubspec.lock': QUALITY_CHECKS | {'android'},
            'mobile/integration_test/app_flows_test.dart': QUALITY_CHECKS | {'android'},
            'mobile/ios/Runner/Info.plist': QUALITY_CHECKS,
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
            '.github/mobile-ci-paths.yaml': QUALITY_CHECKS | {'android'},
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
        all_quality = "steps.filter.outcome == 'skipped' || steps.filter.outputs.shared == 'true' || steps.filter.outputs.quality == 'true'"
        self.assertEqual(outputs['all_quality'], '${{ ' + all_quality + ' }}')
        self.assertEqual(outputs['quality'], '${{ ' + all_quality +
                         " || steps.filter.outputs.unit == 'true' || steps.filter.outputs.visual == 'true' }}")
        for lane in ('unit', 'visual'):
            self.assertEqual(outputs[lane], '${{ steps.filter.outputs.' + lane + ' }}')

        job = jobs['quality']
        self.assertEqual(job['if'], "needs.changes.outputs.quality == 'true'")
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
        for lane in ('quality', 'android'):
            self.assertIn("steps.filter.outcome == 'skipped'", changes['outputs'][lane])
        self.assertIn('schedule', events)
        self.assertIn('workflow_dispatch', events)
        group = WORKFLOW['concurrency']['group']
        self.assertIn('github.event_name', group)
        self.assertIn('github.ref', group)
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
        ])

    def test_ready_requires_success_for_selected_lanes(self):
        job = WORKFLOW['jobs']['ready']
        self.assertEqual(set(job['needs']), {'changes', 'quality', 'android'})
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
                           ANDROID=android, QUALITY_RESULT=quality_result, ANDROID_RESULT=android_result)
                result = subprocess.run(['bash', '-ec', gate], env=env, capture_output=True)
                self.assertEqual(result.returncode == 0, passed, result.stderr)
