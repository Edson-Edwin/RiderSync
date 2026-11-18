import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/features/profile_setup/presentation/steps/vehicle_step.dart';

void main() {
  testWidgets(
      'vehicle setup accepts vintage years and optional electric displacement',
      (tester) async {
    final form = GlobalKey<FormState>();
    await tester.pumpWidget(ProviderScope(
      child: MaterialApp(
        home: Scaffold(
            body: SingleChildScrollView(child: VehicleStep(formKey: form))),
      ),
    ));
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(2), 'KL 01 TEST');
    expect(form.currentState!.validate(), isTrue);
    await tester.enterText(fields.at(0), '1884');
    await tester.enterText(fields.at(1), '0x20');
    expect(form.currentState!.validate(), isFalse);
    await tester.pump();
    expect(find.textContaining('Model year must'), findsOneWidget);
    expect(find.textContaining('Engine size (cc) must'), findsOneWidget);
    await tester.enterText(fields.at(0), '1885');
    await tester.enterText(fields.at(1), '');
    expect(form.currentState!.validate(), isTrue);
  });
}
