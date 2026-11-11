"""Pure XML/subprocess-contract tests; never connects to an Android device."""
import contextlib
import io
import shlex
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET
import android_ui as ui


def node(text='', box='[0,0][320,640]', package=ui.PACKAGE, **attrs):
    return ET.Element('node', {'text': text, 'bounds': box, 'package': package,
                              'enabled': 'true', **attrs})


def app():
    root = ET.Element('hierarchy')
    window = node(box='[0,24][320,600]')
    root.append(window)
    return root, window


class AndroidUiTests(unittest.TestCase):
    def test_refuses_foreign_foreground_or_focused_window(self):
        root, _ = app()
        root.append(node(package='com.android.permissioncontroller'))
        with self.assertRaises(ui.UIError):
            ui.require_app(root)
        root, window = app()
        window.append(node(package='other.app', focused='true'))
        with self.assertRaises(ui.UIError):
            ui.require_app(root)

    def test_keyboard_allowed_only_with_app_editor_focus(self):
        root, window = app()
        editor = node(box='[20,100][300,150]', focused='true', **{'class': 'android.widget.EditText'})
        window.append(editor)
        root.append(node(package='com.google.android.inputmethod.latin', box='[0,350][320,640]'))
        self.assertIn(editor, ui.require_app(root))
        editor.set('focused', 'false')
        with self.assertRaises(ui.UIError):
            ui.require_app(root)

    def test_exact_match_beats_prefix_and_uses_smallest_clickable_container(self):
        root, window = app()
        outer = node(box='[0,24][320,600]', clickable='true')
        button = node(box='[10,100][200,160]', clickable='true')
        button.append(node(text='Sign in', box='[40,115][160,145]'))
        outer.append(button)
        outer.append(node(text='Sign in with another account', box='[5,200][300,250]', clickable='true'))
        window.append(outer)
        self.assertEqual(ui.tap_target(root, 'sign in'), (10, 100, 200, 160))
        self.assertEqual(ui.tap_target(root, 'another account'), (5, 200, 300, 250))

    def test_password_fields_are_redacted_without_mutating_original(self):
        root, window = app()
        password = node(text='secret-value', password='true', **{'content-desc': 'secret-value'})
        window.append(password)
        clean = ET.tostring(ui.sanitized(root), encoding='unicode')
        self.assertNotIn('secret-value', clean)
        self.assertEqual(password.get('text'), 'secret-value')
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            ui.print_labels(root, 1)
        self.assertNotIn('secret-value', out.getvalue())
        with self.assertRaises(ui.UIError):
            ui.tap_target(root, 'secret-value')

    def test_password_label_remains_tappable_without_exposing_its_value(self):
        root, window = app()
        window.append(node(text='hidden-value', box='[20,200][300,250]', password='true',
                           clickable='true', **{'content-desc': 'Password'}))
        self.assertEqual(ui.tap_target(root, 'Password'), (20, 200, 300, 250))
        clean = ET.tostring(ui.sanitized(root), encoding='unicode')
        self.assertIn('Password', clean)
        self.assertNotIn('hidden-value', clean)

    def test_shell_arguments_are_remote_quoted_and_serial_is_explicit(self):
        device = ui.Device('/sdk/adb', 'test-device')
        result = type('Result', (), {'stdout': b'', 'stderr': b'', 'returncode': 0})()
        text = "hello%s'$(touch /bad);!"
        with patch.object(ui.subprocess, 'run', return_value=result) as run:
            device.shell('input', 'text', text, sensitive=True)
        argv = run.call_args.args[0]
        self.assertEqual(argv[:4], ['/sdk/adb', '-s', 'test-device', 'shell'])
        self.assertEqual(shlex.split(argv[4]), ['input', 'text', text])
        self.assertFalse(run.call_args.kwargs.get('shell', False))

    def test_missing_serial_rejected_before_adb_discovery(self):
        with patch.dict(ui.os.environ, {}, clear=True), patch.object(ui, 'discover_adb') as discover:
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                ui.main(['inspect'])
            discover.assert_not_called()


if __name__ == '__main__':
    unittest.main()
