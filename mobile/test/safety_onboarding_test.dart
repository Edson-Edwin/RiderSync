import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/features/profile_setup/domain/profile_setup_provider.dart';
import 'package:roadsync_mobile/features/profile_setup/presentation/steps/sos_step.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

void main() {
  for (final scenario in [
    (size: const Size(390, 844), scale: 1.0),
    (size: const Size(320, 568), scale: 1.5),
  ]) {
    testWidgets(
        'safety onboarding explains manual contact use at ${scenario.size.width}px / ${scenario.scale}x text',
        (tester) async {
      tester.view.physicalSize = scenario.size;
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final container = ProviderContainer();
      addTearDown(container.dispose);
      await tester.pumpWidget(UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          theme: AppTheme.lightTheme,
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(
              textScaler: TextScaler.linear(scenario.scale),
            ),
            child: child!,
          ),
          home: Scaffold(
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: SosStep(formKey: GlobalKey<FormState>()),
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();

      expect(find.textContaining('Save someone you can call manually'),
          findsOneWidget);
      expect(
          find.textContaining(
              'does not detect crashes or automatically alert contacts or emergency services'),
          findsOneWidget);
      expect(
          find.textContaining('will be notified automatically'), findsNothing);
      expect(tester.takeException(), isNull);

      final name =
          find.widgetWithText(TextFormField, 'Enter emergency contact name');
      await tester.ensureVisible(name);
      await tester.enterText(name, 'Trusted Friend');
      await tester.pumpAndSettle();
      expect(
          container.read(profileSetupProvider).emergencyName, 'Trusted Friend');
      expect(find.textContaining('does not detect crashes'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
