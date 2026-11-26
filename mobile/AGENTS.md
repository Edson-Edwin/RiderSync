# Flutter client

Start with [mobile setup](README.md) and the [QA runner](QA.md). Follow the affected screen into its service and `lib/core/network/` before changing a request. Keep wire names, nullable fields and pagination compatible with the service. Reuse the existing session and secure storage paths for protected data.

- For sharing, permission or account changes, test denial, expiry, background/resume and sign-out as applicable. Check that an outstanding async completion cannot restore private data after access is lost.
- Keep attendance and location consent separate. For flaky connections, distinguish a saved copy, a pending write, and a server-confirmed result in the screen state.
- From `mobile/`, run `flutter pub get` for a fresh checkout. Run the affected test with one worker, for example `flutter test --no-pub --concurrency=1 test/api_contract_test.dart`. Use `flutter analyze --no-pub` for Dart changes.
- From the repository root, `python3 mobile/tool/qa.py unit` runs the analyzer, tests and coverage. Choose the `device` lane for native behavior and a physical device check for hardware claims. Verify the target with `adb devices -l` and use a dedicated test device/profile. The runner installs an integration-test app.
- Run container and device lanes one at a time. After backend QA, use `python3 mobile/tool/local_device_backend.py down` from the repository root to remove the disposable stack. Share sanitized reports from the run and keep credential manifests and device state private.
