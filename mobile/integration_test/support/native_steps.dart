import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

/// Element-based interaction, bounded waits, and per-checkpoint evidence.
class NativeSteps {
  final WidgetTester tester;
  final IntegrationTestWidgetsFlutterBinding binding;
  final Stopwatch clock = Stopwatch()..start();
  final List<Map<String, Object?>> checkpoints;
  bool _androidSurfaceConverted = false;
  NativeSteps(this.tester, this.binding, this.checkpoints);

  Finder field(String label) => find.widgetWithText(TextFormField, label);

  /// Displayed labels only: find.text also matches editable input values.
  Finder text(String value) =>
      find.byWidgetPredicate((widget) => widget is Text && widget.data == value,
          description: 'Text label "$value"');
  Finder input(String hint) => find.byWidgetPredicate(
      (widget) => widget is TextField && widget.decoration?.hintText == hint);
  Finder get verticalScrollables => find.byWidgetPredicate((widget) =>
      widget is Scrollable &&
      (widget.axisDirection == AxisDirection.down ||
          widget.axisDirection == AxisDirection.up));

  Future<void> waitFor(Finder finder,
      {Duration timeout = const Duration(seconds: 35)}) async {
    final watch = Stopwatch()..start();
    while (!tester.any(finder)) {
      if (watch.elapsed > timeout) {
        throw TestFailure(
            'Timed out waiting for $finder. Visible text: ${find.byType(Text).evaluate().map((e) => (e.widget as Text).data).whereType<String>().take(25).join(' | ')}');
      }
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> waitGone(Finder finder,
      {Duration timeout = const Duration(seconds: 35)}) async {
    final watch = Stopwatch()..start();
    while (tester.any(finder)) {
      if (watch.elapsed > timeout) {
        throw TestFailure('Timed out waiting for $finder to disappear.');
      }
      await tester.pump(const Duration(milliseconds: 100));
    }
    await settle();
  }

  Future<void> settle() async {
    await tester.pumpAndSettle(const Duration(milliseconds: 100),
        EnginePhase.sendSemanticsUpdate, const Duration(seconds: 35));
  }

  Future<void> reveal(Finder finder) async {
    if (tester.any(finder)) {
      await tester.ensureVisible(finder.first);
    } else {
      expect(verticalScrollables, findsWidgets,
          reason: 'No scrollable view contains $finder');
      final viewport =
          tester.view.physicalSize.height / tester.view.devicePixelRatio;
      await tester.scrollUntilVisible(finder, viewport * .4,
          scrollable: verticalScrollables.last,
          maxScrolls: 70,
          duration: const Duration(milliseconds: 100));
    }
    await settle();
    expect(finder, findsWidgets);
  }

  Future<void> tap(Finder finder, {bool scroll = true}) async {
    if (scroll) {
      await reveal(finder);
    } else {
      await waitFor(finder);
    }
    await tester.tap(finder.first);
    await settle();
  }

  Future<void> enter(String label, String value) async {
    final target = field(label);
    await reveal(target);
    await tester.enterText(target, value);
    await tester.pump();
  }

  Future<void> dismissKeyboard() async {
    FocusManager.instance.primaryFocus?.unfocus();
    // Platform IME animations can outlast Flutter's scheduled frames.
    final watch = Stopwatch()..start();
    final hidden = Stopwatch()..start();
    while (watch.elapsed < const Duration(seconds: 15)) {
      await tester.pump(const Duration(milliseconds: 100));
      if (tester.view.viewInsets.bottom > 0) {
        hidden.reset();
      } else if (hidden.elapsed >= const Duration(milliseconds: 400)) {
        await settle();
        return;
      }
    }
    throw TestFailure('Keyboard did not close before the next interaction.');
  }

  /// Platform IME animation can start after Flutter has no scheduled frames.
  /// Keep the keyboard open and wait for real view insets to stop changing
  /// before tapping controls that move above it.
  Future<void> waitForKeyboard(
      {Duration timeout = const Duration(seconds: 15)}) async {
    final watch = Stopwatch()..start();
    final stable = Stopwatch();
    var previousInset = -1.0;
    while (watch.elapsed < timeout) {
      await tester.pump(const Duration(milliseconds: 100));
      final inset = tester.view.viewInsets.bottom;
      if (inset <= 0 || (inset - previousInset).abs() > .5) {
        stable
          ..reset()
          ..start();
      } else if (stable.elapsed >= const Duration(milliseconds: 400)) {
        return;
      }
      previousInset = inset;
    }
    throw TestFailure(
        'Native keyboard did not become visible with stable insets within $timeout; last bottom inset: $previousInset.');
  }

  Future<void> nav(String label) => tap(
      find.byWidgetPredicate(
          (widget) => widget is NavigationDestination && widget.label == label),
      scroll: false);
  Future<void> back() async {
    await tester.pageBack();
    await settle();
  }

  Future<void> checkpoint(String name) async {
    await dismissKeyboard();
    expect(tester.takeException(), isNull,
        reason: 'Flutter framework exception at $name');
    checkpoints.add({
      'name': name,
      'elapsed_ms': clock.elapsedMilliseconds,
      'width': tester.view.physicalSize.width / tester.view.devicePixelRatio,
      'height': tester.view.physicalSize.height / tester.view.devicePixelRatio
    });
    if (defaultTargetPlatform == TargetPlatform.android &&
        !_androidSurfaceConverted) {
      await binding.convertFlutterSurfaceToImage();
      _androidSurfaceConverted = true;
      await tester.pump();
    }
    await binding.takeScreenshot(name);
  }
}
