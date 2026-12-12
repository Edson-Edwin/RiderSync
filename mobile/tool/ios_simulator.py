"""Run native and Flutter smoke tests on fresh RiderSync iOS simulators, one at a time."""
import argparse
import json
import os
from pathlib import Path
import platform
import resource
import subprocess
import time
import uuid


MOBILE = Path(__file__).resolve().parents[1]
PRIMARY = ('iPhone 17', '26.5')
EXTENDED = [('iPhone 16e', '26.2'), ('iPhone 17 Pro Max', '26.5'), ('iPad (A16)', '26.5')]


def simulator_type(inventory, model, version):
    # Work with installed runtimes and device types even when Xcode hasn't
    # pre-created a simulator of this size (or the user renamed its device).
    identifier = 'com.apple.CoreSimulator.SimRuntime.iOS-' + version.replace('.', '-')
    runtime = next((r for r in inventory['runtimes']
                    if r['identifier'] == identifier and r['isAvailable']), None)
    if runtime is None:
        raise RuntimeError(f'Install the iOS {version} simulator runtime to exercise {model}.')
    for device in inventory['devicetypes']:
        if device['name'] == model:
            return device['identifier'], identifier
    raise RuntimeError(f'Install the {model} simulator profile for iOS {version}.')


def command(*args, capture=False, private=False, timeout=1200):
    output = subprocess.DEVNULL if private else (subprocess.PIPE if capture else None)
    return subprocess.run(args, cwd=MOBILE, check=True, text=True, stdout=output,
                          stderr=subprocess.DEVNULL if private else None, timeout=timeout).stdout


def run_suite(result, suite, *args, **options):
    try:
        command(*args, **options)
    except subprocess.TimeoutExpired:
        result[suite] = 'timeout'
        raise
    except (OSError, subprocess.CalledProcessError):
        result[suite] = 'failed'
        raise
    result[suite] = 'passed'


def exercise(inventory, model, version, result, fixture=None):
    device_type, runtime = simulator_type(inventory, model, version)
    udid = command('xcrun', 'simctl', 'create', f'RiderSync QA {uuid.uuid4().hex[:8]}',
                   device_type, runtime, capture=True).strip()
    try:
        command('xcrun', 'simctl', 'bootstatus', udid, '-b', timeout=300)
        appearance = 'dark' if model in {'iPhone 16e', 'iPhone 17 Pro Max'} else 'light'
        text_size = 'accessibility-extra-extra-extra-large' if model == 'iPhone 17 Pro Max' else 'large'
        command('xcrun', 'simctl', 'ui', udid, 'appearance', appearance)
        command('xcrun', 'simctl', 'ui', udid, 'content_size', text_size)
        result.update(appearance=appearance, text_size=text_size)
        # Flutter integration tests replace FLUTTER_TARGET. Restore the actual
        # app entry point and resolve native dependencies before each XCTest.
        command('flutter', 'build', 'ios', '--simulator', '--debug', '--config-only', '--no-pub')
        run_suite(result, 'native_tests', 'xcodebuild', 'test', '-quiet',
                  '-workspace', 'ios/Runner.xcworkspace', '-scheme', 'Runner', '-configuration',
                  'Debug', '-destination', f'id={udid}', '-parallel-testing-enabled', 'NO',
                  '-only-testing:RunnerTests')
        keep_install = ['--no-uninstall'] if fixture else []
        run_suite(result, 'flutter_smoke', 'flutter', 'test', '--no-pub', *keep_install,
                  '--dart-define=RIDERSYNC_IOS_QA=true', '-d', udid, 'integration_test/ios_smoke_test.dart')
        if fixture:
            from ios_simulator_fixture import definition_file

            container = command('xcrun', 'simctl', 'get_app_container', udid,
                                'io.ridersync.mobile.qa', 'data', capture=True).strip()
            with definition_file(fixture, Path(container) / 'Documents') as definitions:
                run_suite(result, 'backend_journeys', 'flutter', 'test', '--no-pub', '--no-uninstall',
                          f'--dart-define-from-file={definitions}', '-d', udid,
                          'integration_test/app_flows_test.dart', private=True, timeout=1800)
    finally:
        try:
            subprocess.run(['xcrun', 'simctl', 'shutdown', udid], cwd=MOBILE, check=False, timeout=60)
        finally:
            command('xcrun', 'simctl', 'delete', udid, timeout=60)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--extended', action='store_true', help='Also exercise an older runtime, large iPhone and iPad.')
    parser.add_argument('--backend-manifest', type=Path,
                        help='Also run the full journeys against the active backend_smoke.py fixture on this Mac.')
    parser.add_argument('--report', type=Path, default=MOBILE / 'build/qa/ios/summary.json')
    args = parser.parse_args()
    if platform.system() != 'Darwin':
        parser.exit(2, 'The iOS simulator lane requires macOS and Xcode.\n')
    started = time.monotonic()
    profiles = [{'model': model, 'iOS': version, 'native_tests': 'not_run', 'flutter_smoke': 'not_run'}
                for model, version in [PRIMARY] + (EXTENDED if args.extended else [])]
    report = {'revision': command('git', 'rev-parse', 'HEAD', capture=True).strip(),
              'profiles': profiles, 'passed': False}
    try:
        fixture = None
        if args.backend_manifest:
            from ios_simulator_fixture import load

            for result in profiles:
                result['backend_journeys'] = 'not_run'
            fixture = load(args.backend_manifest)
        report['xcode'] = command('xcodebuild', '-version', capture=True).strip()
        report['cocoapods'] = command('pod', '--version', capture=True).strip()
        # A fresh SDK can print bootstrap progress on stdout during its first command.
        command('flutter', 'pub', 'get', '--enforce-lockfile')
        report['flutter_revision'] = json.loads(command('flutter', '--version', '--machine', capture=True))['frameworkRevision']
        inventory = json.loads(command('xcrun', 'simctl', 'list', '--json', capture=True))
        for result in profiles:
            before = time.monotonic()
            try:
                exercise(inventory, result['model'], result['iOS'], result, fixture)
            finally:
                result['elapsed_seconds'] = round(time.monotonic() - before, 1)
        report['passed'] = True
    finally:
        report['elapsed_seconds'] = round(time.monotonic() - started, 1)
        report['largest_child_peak_rss_bytes'] = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
        pub_cache = Path(os.getenv('PUB_CACHE') or Path.home() / '.pub-cache')
        if pub_cache.is_dir():
            usage = subprocess.run(['du', '-sk', str(pub_cache)], capture_output=True, text=True)
            if usage.returncode == 0:
                report['pub_cache_kib'] = int(usage.stdout.split()[0])
        if os.environ.get('IOS_RUNNER_STARTED_EPOCH'):
            elapsed = time.time() - int(os.environ['IOS_RUNNER_STARTED_EPOCH'])
            report['runner_elapsed_minutes_through_tests'] = round(elapsed / 60, 2)
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + '\n')


if __name__ == '__main__':
    main()
