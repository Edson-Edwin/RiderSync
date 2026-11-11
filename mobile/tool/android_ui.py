#!/usr/bin/env python3
"""Small, app-scoped Android UI helper (Python standard library only).

Examples:
  ANDROID_SERIAL=DEVICE python3 mobile/tool/android_ui.py inspect
  python3 mobile/tool/android_ui.py --serial DEVICE tap 'Sign in'
  python3 mobile/tool/android_ui.py --serial DEVICE type 'Rider Name'
  python3 mobile/tool/android_ui.py --serial DEVICE capture profile

Every action requires RiderSync in the foreground. Password text is redacted
from saved XML and console output. Screenshots contain the visible device UI.
Android's `input text` supports printable ASCII here; spaces become `%s`.
"""
from __future__ import annotations

import argparse
import copy
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import uuid
import xml.etree.ElementTree as ET

PACKAGE = 'com.example.roadsync_mobile'
OUTPUT = Path(__file__).resolve().parents[1] / 'build' / 'device-review'
BOUNDS = re.compile(r'^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$')


class UIError(RuntimeError):
    pass


def discover_adb(explicit: str | None = None) -> str:
    candidates = [explicit, os.environ.get('ADB')]
    for key in ('ANDROID_SDK_ROOT', 'ANDROID_HOME'):
        if os.environ.get(key):
            candidates.append(str(Path(os.environ[key]) / 'platform-tools' / 'adb'))
    candidates.extend([shutil.which('adb'), str(Path.home() / 'Android/Sdk/platform-tools/adb')])
    for candidate in candidates:
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return candidate
    raise UIError('adb not found. Set ANDROID_SDK_ROOT, ANDROID_HOME, ADB, or --adb.')


def bounds(node: ET.Element) -> tuple[int, int, int, int] | None:
    match = BOUNDS.fullmatch(node.get('bounds', ''))
    if not match:
        return None
    x1, y1, x2, y2 = map(int, match.groups())
    return (x1, y1, x2, y2) if x2 > x1 and y2 > y1 else None


def area(box: tuple[int, int, int, int]) -> int:
    return (box[2] - box[0]) * (box[3] - box[1])


def nodes(root: ET.Element) -> list[ET.Element]:
    return [node for node in root.iter('node') if node.get('package') == PACKAGE]


def require_app(root: ET.Element) -> list[ET.Element]:
    app_nodes = nodes(root)
    if not app_nodes or not any(bounds(node) for node in app_nodes):
        raise UIError('RiderSync is not visible. Open the app before using this command.')
    # UIAutomator lists windows in drawing order. A foreign app/dialog above
    # RiderSync must never receive our back, swipe, keyboard, or tap actions.
    windows = list(root) if root.tag == 'hierarchy' else [root]
    app_windows = [i for i, node in enumerate(windows)
                   if any(child.get('package') == PACKAGE for child in node.iter('node'))]
    if not app_windows:
        raise UIError('Cannot establish the RiderSync foreground window.')
    app_box = max((bounds(node) for node in app_nodes if bounds(node)), key=area)
    focused_editor = any(node.get('focused') == 'true' and node.get('class', '').endswith('EditText')
                         for node in app_nodes)
    for window in windows[max(app_windows) + 1:]:
        for node in window.iter('node'):
            package = node.get('package', '')
            if package in ('', PACKAGE):
                continue
            # A keyboard is allowed only while our app retains an editor's
            # focus; its keys are never candidates for tap/swipe commands.
            if focused_editor and ('inputmethod' in package or package == 'com.samsung.android.honeyboard'):
                continue
            box = bounds(node)
            if package == 'com.android.systemui' and box and (
                    box[2] <= app_box[0] or box[0] >= app_box[2]
                    or box[3] <= app_box[1] or box[1] >= app_box[3]):
                continue  # Status/navigation bars outside the app window.
            raise UIError('Another window covers RiderSync. Dismiss it manually first.')
    # Flutter exposes the app's focused node. A foreign focused control (for
    # example a permission dialog) takes precedence over visible app content.
    if any(node.get('focused') == 'true' and node.get('package') not in ('', PACKAGE)
           for node in root.iter('node')):
        raise UIError('Another app or system dialog has focus. Return to RiderSync first.')
    return app_nodes


def sanitized(root: ET.Element) -> ET.Element:
    result = copy.deepcopy(root)
    for node in result.iter('node'):
        if node.get('password') == 'true':
            value = node.get('text', '')
            if 'text' in node.attrib:
                node.set('text', '[REDACTED]')
            if value and 'content-desc' in node.attrib:
                node.set('content-desc', node.get('content-desc', '').replace(value, '[REDACTED]'))
        elif node.get('package') != PACKAGE:
            node.set('text', '')
            node.set('content-desc', '')
    return result


def print_labels(root: ET.Element, limit: int) -> None:
    found = []
    for node in nodes(sanitized(root)):
        label = node.get('content-desc') or node.get('text')
        if not label:
            continue
        flags = [key for key in ('clickable', 'focused', 'password') if node.get(key) == 'true']
        # Escape control characters and cap long chat/profile content.
        label = repr(label[:180])
        found.append(f'{label}  {node.get("bounds", "?")}  {",".join(flags)}')
    for line in found[:limit]:
        print(line)
    if len(found) > limit:
        print(f'… {len(found) - limit} more labels omitted (--limit to increase).')


def tap_target(root: ET.Element, label: str) -> tuple[int, int, int, int]:
    app_nodes = require_app(root)
    needle = label.casefold().strip()
    if not needle:
        raise UIError('Tap label must not be empty.')
    matches: list[tuple[int, ET.Element]] = []
    for node in app_nodes:
        if node.get('enabled', 'true') != 'true' or not bounds(node):
            continue
        labels = (node.get('text', ''), node.get('content-desc', ''))
        if node.get('password') == 'true':
            # Password field labels remain usable, but never match their value.
            value, description = labels
            labels = ('', description.replace(value, '[REDACTED]') if value else description)
        for candidate in labels:
            candidate = candidate.casefold().strip()
            if candidate == needle:
                matches.append((0, node))
            elif candidate.startswith(needle):
                matches.append((1, node))
            elif needle in candidate:
                matches.append((2, node))
    if not matches:
        raise UIError('No matching RiderSync control. Run inspect to see current labels.')
    rank = min(item[0] for item in matches)
    targets = []
    for priority, node in matches:
        if priority != rank:
            continue
        target = bounds(node)
        assert target is not None
        containers = []
        for candidate in app_nodes:
            box = bounds(candidate)
            if (box and candidate.get('clickable') == 'true'
                    and candidate.get('enabled', 'true') == 'true'
                    and box[0] <= target[0] and box[1] <= target[1]
                    and box[2] >= target[2] and box[3] >= target[3]):
                containers.append(box)
        # Editable Flutter semantics sometimes omit clickable; a labeled,
        # enabled app node is still a valid tap target via its own bounds.
        targets.append(min(containers, key=area) if containers else target)
    return min(targets, key=area)


class Device:
    def __init__(self, adb: str, serial: str):
        self.adb, self.serial = adb, serial

    def run(self, *args: str, sensitive: bool = False) -> bytes:
        try:
            result = subprocess.run([self.adb, '-s', self.serial, *args],
                                    capture_output=True, timeout=20, check=False)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise UIError('adb did not complete; check the selected device and USB connection.') from exc
        if result.returncode:
            detail = '' if sensitive else result.stderr.decode(errors='replace').strip()[:240]
            raise UIError('adb command failed.' + (f' {detail}' if detail else ''))
        return result.stdout

    def shell(self, *args: str, sensitive: bool = False) -> bytes:
        # adb shell invokes a remote shell even though subprocess uses no local
        # shell. Quote every remote argument, including text and metacharacters.
        return self.run('shell', ' '.join(shlex.quote(arg) for arg in args), sensitive=sensitive)

    def dump(self) -> ET.Element:
        path = f'/data/local/tmp/ridersync-ui-{uuid.uuid4().hex[:12]}.xml'
        try:
            self.shell('uiautomator', 'dump', '--compressed', path)
            data = self.run('exec-out', 'cat', path)
            return ET.fromstring(data)
        except ET.ParseError as exc:
            raise UIError('UIAutomator returned invalid XML. Wait for the screen to settle and retry.') from exc
        finally:
            try:
                self.shell('rm', '-f', path)
            except UIError:
                pass

    def capture(self, root: ET.Element, name: str) -> None:
        require_app(root)
        OUTPUT.mkdir(parents=True, exist_ok=True)
        xml = OUTPUT / f'{name}.xml'
        ET.ElementTree(sanitized(root)).write(xml, encoding='utf-8', xml_declaration=True)
        image = self.run('exec-out', 'screencap', '-p')
        if not image.startswith(b'\x89PNG\r\n\x1a\n'):
            raise UIError('Device did not return a PNG screenshot.')
        png = OUTPUT / f'{name}.png'
        png.write_bytes(image)
        print(f'XML: {xml}\nScreenshot: {png}')


def parser() -> argparse.ArgumentParser:
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument('--serial', default=os.environ.get('ANDROID_SERIAL'))
    cli.add_argument('--adb', help='Path to adb executable')
    cli.add_argument('--limit', type=int, default=50, help='Maximum labels printed (1–200)')
    commands = cli.add_subparsers(dest='command', required=True)
    commands.add_parser('inspect', help='Save redacted XML and print app labels/bounds')
    commands.add_parser('tap').add_argument('label')
    commands.add_parser('type', help='Type into the focused RiderSync EditText').add_argument('text')
    commands.add_parser('back')
    commands.add_parser('swipe').add_argument('direction', choices=('up', 'down'))
    commands.add_parser('capture').add_argument('name', help='Artifact basename: letters, numbers, dot, dash, underscore')
    return cli


def main(argv: list[str] | None = None) -> int:
    cli = parser()
    args = cli.parse_args(argv)
    if not args.serial or not args.serial.strip() or args.serial.startswith('-'):
        cli.error('Provide --serial DEVICE or set ANDROID_SERIAL.')
    if not 1 <= args.limit <= 200:
        cli.error('--limit must be between 1 and 200.')
    if args.command == 'capture' and not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,79}', args.name):
        cli.error('Capture name must be 1–80 safe filename characters, starting with a letter or number.')
    try:
        device = Device(discover_adb(args.adb), args.serial)
        root = device.dump()
        app_nodes = require_app(root)
        if args.command == 'inspect':
            OUTPUT.mkdir(parents=True, exist_ok=True)
            path = OUTPUT / 'latest.xml'
            ET.ElementTree(sanitized(root)).write(path, encoding='utf-8', xml_declaration=True)
            print_labels(root, args.limit)
            print(f'XML: {path}')
        elif args.command == 'capture':
            device.capture(root, args.name)
        elif args.command == 'tap':
            x1, y1, x2, y2 = tap_target(root, args.label)
            device.shell('input', 'tap', str((x1 + x2) // 2), str((y1 + y2) // 2))
            print(f'Tapped app control at {(x1, y1, x2, y2)}.')
        elif args.command == 'type':
            focused = [node for node in app_nodes if node.get('focused') == 'true'
                       and node.get('class', '').endswith('EditText')
                       and node.get('enabled', 'true') == 'true']
            if len(focused) != 1:
                raise UIError('Focus one RiderSync text field before typing.')
            if any(ord(char) < 32 or ord(char) > 126 for char in args.text) or '%s' in args.text:
                raise UIError('adb text input supports printable ASCII here; literal %s and control characters are unsupported.')
            device.shell('input', 'text', args.text.replace(' ', '%s'), sensitive=True)
            print('Typed into the focused app field.')
        elif args.command == 'back':
            device.shell('input', 'keyevent', 'KEYCODE_BACK')
            print('Sent Back in RiderSync.')
        elif args.command == 'swipe':
            scrollables = [bounds(node) for node in app_nodes if node.get('scrollable') == 'true' and bounds(node)]
            available = scrollables or [bounds(node) for node in app_nodes if bounds(node)]
            x1, y1, x2, y2 = max(available, key=area)
            x = (x1 + x2) // 2
            upper, lower = y1 + (y2 - y1) // 4, y1 + (y2 - y1) * 3 // 4
            start, end = (lower, upper) if args.direction == 'up' else (upper, lower)
            device.shell('input', 'swipe', str(x), str(start), str(x), str(end), '350')
            print(f'Swiped {args.direction} inside RiderSync.')
        return 0
    except UIError as exc:
        print(f'Error: {exc}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
