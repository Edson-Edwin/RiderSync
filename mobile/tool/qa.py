#!/usr/bin/env python3
"""Run reproducible RiderSync mobile QA and write machine-readable evidence.

Examples (repository root):
  python3 mobile/tool/qa.py unit
  python3 mobile/tool/qa.py all --device SERIAL --skip-backend-build
  python3 mobile/tool/qa.py package

The full lane builds isolated backend images, creates disposable test accounts,
and installs an integration-test app on the selected Android device. It never
targets a production URL. Missing prerequisites and skipped tests fail the run.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
import zipfile

from android_ui import discover_adb

ROOT = Path(__file__).resolve().parents[2]
MOBILE = ROOT / 'mobile'
LANES = ('unit', 'backend', 'device', 'visual', 'package', 'all')
ANDROID_QA_PACKAGE = 'io.ridersync.mobile.qa'


def coverage(path: Path) -> dict:
    files, current = {}, None
    for line in path.read_text().splitlines():
        if line.startswith('SF:'):
            current = line[3:]
            if '/proto/' in current or current.endswith('.g.dart'):
                current = None
            if current is not None:
                files.setdefault(current, {})
        elif line.startswith('DA:') and current is not None:
            number, hits, *_ = line[3:].split(',')
            files[current][int(number)] = max(int(hits), files[current].get(int(number), 0))
    total = sum(len(lines) for lines in files.values())
    hit = sum(sum(n > 0 for n in lines.values()) for lines in files.values())
    if not total:
        raise ValueError('Coverage report contains no application lines')
    return {'hit': hit, 'lines': total, 'percent': round(100 * hit / total, 2),
            'files': {name: {'hit': sum(n > 0 for n in lines.values()), 'lines': len(lines)}
                      for name, lines in sorted(files.items())}}


def test_events(path: Path) -> list[dict]:
    tests, errors = {}, {}
    for line in path.read_text(errors='replace').splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        if event.get('type') == 'testStart':
            test = event['test']
            tests[test['id']] = {'name': test['name'], 'status': 'incomplete',
                                'started_ms': event.get('time', 0)}
        elif event.get('type') == 'error':
            errors.setdefault(event.get('testID'), []).append(str(event.get('error', 'Test failure')))
        elif event.get('type') == 'testDone' and event.get('testID') in tests:
            test = tests[event['testID']]
            test['hidden'] = event.get('hidden', False)
            test['status'] = 'skipped' if event.get('skipped') else event.get('result', 'error')
            test['seconds'] = max(0, event.get('time', 0) - test.pop('started_ms', 0)) / 1000
            test['errors'] = errors.get(event['testID'], [])
    return [test for test in tests.values() if not test.get('hidden')]


def apk_evidence(path: Path, max_mb: float) -> dict:
    size = path.stat().st_size
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        libraries = [name for name in names if name.startswith('lib/') and name.endswith('.so')]
        if not libraries or any('/arm64-v8a/' not in name for name in libraries):
            raise ValueError('APK must contain ARM64 libraries only')
        if any('kernel_blob' in name or 'VkLayer' in name or 'maplibre' in name for name in names):
            raise ValueError('APK includes a debug payload or the removed MapLibre engine')
    if size > max_mb * 1_000_000:
        raise ValueError(f'APK is {size / 1_000_000:.2f} MB; budget is {max_mb:g} MB')
    return {'bytes': size, 'mb': round(size / 1_000_000, 2), 'budget_mb': max_mb,
            'architectures': ['arm64-v8a']}



def native_evidence(path: Path) -> dict:
    """Require all five native flows and their eleven checkpoint PNGs."""
    expected = {'01-authenticated-dashboard', '01-signed-out', '02-ride-membership',
                '02-chat-delivered', '03-event-joined-and-bookmarked',
                '04-garage-created-and-edited', '04-contact-created-and-edited',
                '04-profile-persisted', '05-rentals-search-results',
                '05-rental-booking-review', '05-rental-cancelled'}
    expected_scenarios = {
        'local authentication validates input, signs in, and signs out',
        'rider discovers a real ride, joins, and sends persisted chat',
        'rider finds an event and toggles real RSVP and bookmark state',
        'garage, safety contacts, and profile changes persist through real APIs',
        'rental place search, booking review, and cancellation use the real service',
    }
    try:
        report = json.loads((path / 'report.json').read_text())
    except (OSError, ValueError) as error:
        raise RuntimeError('Native run produced missing or invalid report evidence') from error
    if not isinstance(report, dict) or not isinstance(report.get('qa'), dict):
        raise RuntimeError('Native run produced invalid report evidence')
    checkpoints = report['qa'].get('checkpoints', [])
    scenarios = report.get('native_scenarios', [])
    screenshots = sorted(path.glob('*.png'))
    valid_scenarios = (isinstance(scenarios, list) and len(scenarios) == 5
                      and all(isinstance(item, dict) and item.get('status') == 'passed'
                              and isinstance(item.get('description'), str) for item in scenarios)
                      and {item['description'] for item in scenarios} == expected_scenarios)
    valid_checkpoints = (isinstance(checkpoints, list) and len(checkpoints) == len(expected)
                         and all(isinstance(item, dict) and isinstance(item.get('name'), str)
                                 for item in checkpoints)
                         and {item['name'] for item in checkpoints} == expected)
    if (not valid_scenarios or not valid_checkpoints
            or {image.stem for image in screenshots} != expected
            or any(not image.is_file() or image.read_bytes()[:8] != b'\x89PNG\r\n\x1a\n'
                   for image in screenshots)):
        raise RuntimeError('Native run produced incomplete checkpoint/screenshot evidence')
    return {'checkpoints': checkpoints, 'screenshots': [image.name for image in screenshots]}


def executable(name: str, explicit: str | None, fallback: Path | None = None) -> str:
    value = explicit or shutil.which(name) or (str(fallback) if fallback and fallback.exists() else None)
    if not value:
        raise RuntimeError(f'{name} not found. Add it to PATH or supply --{name}.')
    return value

def android_device_target(explicit_adb: str | None, requested_serial: str | None) -> tuple[str, str]:
    adb = str(Path(discover_adb(explicit_adb)).absolute())
    devices = subprocess.check_output([adb, 'devices'], text=True, timeout=15)
    online = [line.split()[0] for line in devices.splitlines()[1:] if line.strip().endswith('\tdevice')]
    serial = requested_serial or (online[0] if len(online) == 1 else None)
    if not serial or serial not in online:
        raise RuntimeError('Select one authorized Android device with --device SERIAL; no device test was skipped.')
    return adb, serial


class Run:
    def __init__(self, output: Path, lane: str):
        self.output = output
        output.mkdir(parents=True, exist_ok=False)
        self.data = {'lane': lane, 'started_at': dt.datetime.now(dt.timezone.utc).isoformat(),
                     'status': 'running', 'stages': [], 'tests': []}

    def command(self, name: str, args: list[str], cwd: Path = ROOT, timeout: int = 600,
                *, machine: bool = False, env: dict | None = None) -> Path:
        log = self.output / f'{name}.log'
        stage = {'name': name, 'status': 'running', 'log': log.name}
        self.data['stages'].append(stage)
        print(f'[{name}] running', flush=True)
        started = time.monotonic()
        try:
            with log.open('w') as stream:
                process = subprocess.Popen(args, cwd=cwd, stdout=stream, stderr=subprocess.STDOUT,
                                           start_new_session=True, env={**os.environ, **(env or {})})
                try:
                    stage['exit_code'] = process.wait(timeout=timeout)
                except (subprocess.TimeoutExpired, KeyboardInterrupt):
                    os.killpg(process.pid, signal.SIGTERM)
                    try:
                        process.wait(timeout=8)
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid, signal.SIGKILL)
                        process.wait()
                    raise
            if machine:
                results = test_events(log)
                self.data['tests'].extend({'lane': name, **test} for test in results)
            if stage['exit_code']:
                raise RuntimeError(f'{name} failed (exit {stage["exit_code"]}); see {log}')
            if machine:
                if not results or any(test['status'] != 'success' for test in results):
                    raise RuntimeError(f'{name} has missing, skipped or incomplete test results; see {log}')
            stage['status'] = 'passed'
        except BaseException as error:
            stage['status'] = 'failed'
            stage['error'] = str(error)
            raise
        finally:
            stage['seconds'] = round(time.monotonic() - started, 2)
            print(f'[{name}] {stage["status"]} ({stage["seconds"]}s)', flush=True)
            self.report()
        return log

    def check(self, name, operation):
        stage = {'name': name, 'status': 'running', 'seconds': 0}
        self.data['stages'].append(stage)
        try:
            evidence = operation()
            stage.update(status='passed', evidence=evidence)
            return evidence
        except Exception as error:
            stage.update(status='failed', error=str(error))
            raise
        finally:
            self.report()

    def report(self):
        (self.output / 'summary.json').write_text(json.dumps(self.data, indent=2))
        lines = ['# RiderSync mobile QA', '', f'Status: **{self.data["status"]}**', '',
                 '| Check | Status | Seconds |', '| --- | --- | ---: |']
        for stage in self.data['stages']:
            lines.append(f'| {stage["name"]} | {stage["status"]} | {stage.get("seconds", 0)} |')
        lines += ['', f'Test cases recorded: {len(self.data["tests"])}', '',
                  'See summary.json, junit.xml and the stage logs for details.']
        (self.output / 'summary.md').write_text('\n'.join(lines) + '\n')
        suite = ET.Element('testsuite', name='RiderSync mobile QA')
        for stage in self.data['stages']:
            case = ET.SubElement(suite, 'testcase', classname='qa.stage', name=stage['name'],
                                 time=str(stage.get('seconds', 0)))
            if stage['status'] == 'failed':
                ET.SubElement(case, 'failure', message=stage.get('error', 'Failed')).text = stage.get('log', '')
        for test in self.data['tests']:
            case = ET.SubElement(suite, 'testcase', classname=test['lane'], name=test['name'],
                                 time=str(test.get('seconds', 0)))
            if test['status'] != 'success':
                ET.SubElement(case, 'failure', message=test['status']).text = '\n'.join(test.get('errors', []))
        if self.data['status'] == 'failed' and not suite.findall('.//failure'):
            case = ET.SubElement(suite, 'testcase', classname='qa', name='orchestration')
            ET.SubElement(case, 'failure', message=self.data.get('error', 'QA failed'))
        suite.set('tests', str(len(suite)))
        suite.set('failures', str(len(suite.findall('.//failure'))))
        ET.ElementTree(suite).write(self.output / 'junit.xml', encoding='utf-8', xml_declaration=True)


def build_backend(run):
    for service, image in [('auth-service', 'auth'), ('ride-service', 'rides'),
                           ('rental-service', 'rentals')]:
        run.command('build-' + image, ['docker', 'build', '-t', f'ridersync-render-{image}:test',
                                     str(ROOT / 'services' / service)], timeout=1200)
    for service, image in [('event-service', 'events'), ('chat-service', 'chat'), ('gps-service', 'gps'), ('websocket-service', 'realtime')]:
        run.command('build-' + image, ['docker', 'build', '-t', f'ridersync-render-{image}:test',
                                     '-f', str(ROOT / 'services' / service / 'Dockerfile'), str(ROOT)], timeout=1200)
    run.command('build-media', ['docker', 'build', '-t', 'ridersync-dev-media-service',
                               '-f', str(ROOT / 'services/media-service/Dockerfile'), str(ROOT)], timeout=600)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('lane', choices=LANES, nargs='?', default='unit')
    parser.add_argument('--install-browser-deps', action='store_true',
                        help='Also install Chromium system libraries for visual checks on a fresh runner')
    parser.add_argument('--flutter')
    parser.add_argument('--adb')
    parser.add_argument('--device', help='Explicit authorized adb serial; auto-select only if exactly one is connected')
    parser.add_argument('--output', type=Path, help='New report directory (must not already exist)')
    parser.add_argument('--skip-backend-build', action='store_true', help='Use existing locally built test images')
    parser.add_argument('--min-coverage', type=float, default=70)
    parser.add_argument('--max-apk-mb', type=float, default=25)
    args = parser.parse_args(argv)
    if not 0 <= args.min_coverage <= 100 or args.max_apk_mb <= 0:
        parser.error('Coverage must be 0–100 and APK budget positive')
    output = args.output or MOBILE / 'build/qa' / dt.datetime.now().strftime('%Y%m%d-%H%M%S-%f')
    run = Run(output.resolve(), args.lane)
    owns_usb_forward = False
    try:
        selected = set(LANES[:-1]) if args.lane == 'all' else {args.lane}
        if 'device' in selected:
            adb, serial = android_device_target(args.adb, args.device)
            isolated_android = (not serial.startswith('emulator-')
                                or os.environ.get('RIDERSYNC_ANDROID_QA') == '1')
            if isolated_android:
                installed = run.command('android-qa-preflight', [
                    adb, '-s', serial, 'shell', 'pm', 'list', 'packages', ANDROID_QA_PACKAGE])
                if f'package:{ANDROID_QA_PACKAGE}' in installed.read_text().splitlines():
                    raise RuntimeError('The RiderSync QA package is already installed on this device')
        flutter = executable('flutter', args.flutter, Path.home() / 'development/flutter/bin/flutter')
        if selected & {'unit', 'device', 'visual', 'package'}:
            run.command('dependencies', [flutter, 'pub', 'get'], MOBILE)
        if 'unit' in selected:
            dart = str(Path(flutter).resolve().with_name('dart'))
            run.command('publication-format', [dart, 'format', '--output=none', '--set-exit-if-changed',
                        'lib/core/network/request_id.dart', 'lib/services/ride_publication_service.dart',
                        'test/ride_publication_test.dart'], MOBILE)
            run.command('analyze', [flutter, 'analyze', '--no-pub', '--no-fatal-infos'], MOBILE)
            # The schedule regression exercises both New York DST transitions.
            run.command('flutter-tests', [flutter, 'test', '--no-pub', '--coverage', '--machine', '--concurrency=2'],
                        MOBILE, machine=True, env={'TZ': 'America/New_York'})
            run.command('qa-tool-tests', [sys.executable, '-m', 'unittest', 'discover', '-s', 'mobile/tool', '-p', 'test_*.py'])
            shutil.copy2(MOBILE / 'coverage/lcov.info', run.output / 'lcov.info')
            def check_coverage():
                result = coverage(run.output / 'lcov.info')
                (run.output / 'coverage.json').write_text(json.dumps(result, indent=2))
                if result['percent'] < args.min_coverage:
                    raise RuntimeError(f'Line coverage {result["percent"]}% is below {args.min_coverage}%')
                return {**result, 'minimum_percent': args.min_coverage}
            run.check('coverage-budget', check_coverage)
        if selected & {'backend', 'device'}:
            if not args.skip_backend_build:
                build_backend(run)
            run.command('backend-up', [sys.executable, 'mobile/tool/local_device_backend.py', 'up'], timeout=600)
            try:
                run.command('backend-contracts', [sys.executable, 'mobile/tool/backend_smoke.py',
                            '--report', str(run.output / 'backend.json')], timeout=600)
            finally:
                backend_report = run.output / 'backend.json'
                if backend_report.exists():
                    for case in json.loads(backend_report.read_text()).get('cases', []):
                        run.data['tests'].append({'lane': 'backend', 'name': case['name'],
                            'status': 'success' if case['status'] == 'passed' else case['status'],
                            'seconds': case.get('duration_seconds', 0), 'errors': [case.get('error', '')]})
        if 'device' in selected:
            state = json.loads((MOBILE / 'build/local-device-backend/state.json').read_text())
            reverse_args = [adb, '-s', serial, 'reverse']
            if isolated_android:
                reverse_args.append('--no-rebind')
            run.command('usb-forward', [*reverse_args, 'tcp:8001', f'tcp:{state["port"]}'])
            owns_usb_forward = isolated_android
            # Wake the display without dismissing a secure lock screen or
            # changing persistent device settings. OEM installers can wait
            # indefinitely for a sleeping phone to become interactive.
            run.command('device-wake', [adb, '-s', serial, 'shell', 'input', 'keyevent', '224'])
            # Backend smoke writes a credential-only manifest alongside its report.
            manifest = run.output / 'backend-manifest.json'
            if not manifest.exists():
                raise RuntimeError('Backend QA did not produce backend-manifest.json for device fixtures')
            fixture = json.loads(manifest.read_text())
            if fixture.get('backend_success') is not True:
                raise RuntimeError('Native tests require a successful backend fixture run')
            defines = {**fixture['dart_defines'],
                       'API_BASE_URL': 'http://127.0.0.1:8001/api/v1', 'QA_ALLOW_LOCAL_TESTS': 'true'}
            definitions = run.output / 'device-defines.json'
            definitions.write_text(json.dumps(defines))
            definitions.chmod(0o600)
            native_output = run.output / 'native'
            target = 'integration_test/app_flows_test.dart'
            define_flag = f'--dart-define-from-file={definitions}'
            drive_args = [flutter, 'drive', '--driver=integration_test/driver.dart',
                          f'--target={target}', '-d', serial, define_flag]
            if isolated_android:
                # Flutter drive otherwise guesses the package at startup on a
                # clean build, then can apply its cleanup to that stale ID.
                run.command('android-qa-build', [flutter, 'build', 'apk', '--debug',
                            f'--target={target}', define_flag], MOBILE, timeout=900,
                            env={'RIDERSYNC_ANDROID_QA': '1'})
                apk = MOBILE / 'build/app/outputs/flutter-apk/app-debug.apk'
                sdk = Path(os.environ.get('ANDROID_HOME') or os.environ.get('ANDROID_SDK_ROOT')
                           or Path(adb).parent.parent)
                tools = sdk.glob('build-tools/*/aapt')
                aapt = next((path for path in sorted(tools, reverse=True)
                             if os.access(path, os.X_OK)), None)
                if aapt is None:
                    raise RuntimeError('Android build tools are required to verify the QA package identity')
                badging = run.command('android-qa-package', [str(aapt), 'dump', 'badging', str(apk)])
                if not any(line.startswith(f"package: name='{ANDROID_QA_PACKAGE}'")
                           for line in badging.read_text().splitlines()):
                    raise RuntimeError('The Android test APK must use the isolated RiderSync QA package')
                drive_args.append(f'--use-application-binary={apk}')
            try:
                run.command('android-integration', drive_args, MOBILE, timeout=1200,
                            env={'ADB': adb, 'QA_ARTIFACT_DIR': str(native_output)})
            finally:
                native_report = native_output / 'report.json'
                if native_report.exists():
                    for case in json.loads(native_report.read_text()).get('native_scenarios', []):
                        run.data['tests'].append({'lane': 'android', 'name': case['description'],
                            'status': 'success' if case['status'] == 'passed' else case['status'],
                            'errors': [case.get('details', '')]})
            run.check('native-evidence', lambda: native_evidence(native_output))
        if 'visual' in selected:
            run.command('browser-dependencies', ['npm', 'ci'], ROOT / 'frontend', timeout=600)
            install = ['npx', 'playwright', 'install']
            if args.install_browser_deps:
                install.extend(['--with-deps', '--only-shell'])
            run.command('chromium', [*install, 'chromium'], ROOT / 'frontend', timeout=600)
            run.command('web-build', [flutter, 'build', 'web', '--release'], MOBILE, timeout=600)
            run.command('browser-smoke', ['node', 'mobile/tool/browser_smoke.cjs'])
            shutil.copytree(MOBILE / 'build/visual-review', run.output / 'screenshots')
        if 'package' in selected:
            # Let Flutter regenerate platform tooling for release mode: --no-pub
            # can retain a debug registrant for dev-only integration_test.
            run.command('release-build', [flutter, 'build', 'apk', '--release',
                        '--target-platform', 'android-arm64', '--split-per-abi',
                        '--split-debug-info=build/symbols',
                        '--dart-define=API_BASE_URL=http://127.0.0.1:8001/api/v1'], MOBILE, timeout=900,
                        env={'RIDERSYNC_ANDROID_QA': '1'})
            run.check('apk-budget', lambda: apk_evidence(
                MOBILE / 'build/app/outputs/flutter-apk/app-arm64-v8a-release.apk', args.max_apk_mb))
        run.data['status'] = 'passed'
    except (Exception, KeyboardInterrupt) as error:
        run.data['status'] = 'failed'
        run.data['error'] = str(error) or 'Interrupted'
        print(f'QA failed: {run.data["error"]}', file=sys.stderr)
    finally:
        if owns_usb_forward:
            try:
                run.command('usb-forward-cleanup', [adb, '-s', serial, 'reverse', '--remove', 'tcp:8001'],
                            timeout=15)
            except Exception as error:
                run.data['status'] = 'failed'
                run.data.setdefault('error', str(error))
        run.data['finished_at'] = dt.datetime.now(dt.timezone.utc).isoformat()
        run.report()
        print(f'Report: {run.output / "summary.md"}', flush=True)
    return 0 if run.data['status'] == 'passed' else 1


if __name__ == '__main__':
    sys.exit(main())
