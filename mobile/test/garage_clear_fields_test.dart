import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/garage_screen.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

void main() {
  late Map<String, dynamic> bike;
  late List<Map<String, dynamic>> updates;

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'access'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    bike = {
      'id': 'bike',
      'make': 'Honda',
      'model': 'CB350',
      'year': 2025,
      'license_plate': 'KL 01 AB 1234',
      'color': 'Blue',
      'engine_cc': 350,
      'owner_name': 'Jamie Rider',
      'is_primary': false,
    };
    updates = [];
    ApiClient.client = MockClient((request) async {
      if (request.method == 'PUT') {
        expect(request.url.path, '/api/v1/users/me/motorcycles/bike');
        final data = jsonDecode(request.body) as Map<String, dynamic>;
        updates.add(data);
        // Presence-aware backend: omitted fields stay unchanged, null clears.
        bike = {...bike, ...data};
        return http.Response(jsonEncode(bike), 200);
      }
      expect(request.method, 'GET');
      return http.Response(jsonEncode([bike]), 200);
    });
  });
  tearDown(() => ApiClient.client.close());

  Future<void> host(WidgetTester tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme, home: const GarageScreen())));
    await tester.pumpAndSettle();
  }

  Future<void> edit(WidgetTester tester) async {
    await tester.ensureVisible(find.byTooltip('Edit motorcycle'));
    await tester.tap(find.byTooltip('Edit motorcycle'));
    await tester.pumpAndSettle();
  }

  Future<void> save(WidgetTester tester) async {
    await tester.ensureVisible(find.text('Save'));
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
  }

  testWidgets('cleared optional garage details stay cleared after reload',
      (tester) async {
    await host(tester);
    await edit(tester);
    for (final label in [
      'Year (optional)',
      'Registration number (optional)',
      'Color (optional)',
      'Engine size (cc) (optional)',
      'Owner name (optional)',
    ]) {
      final field = find.widgetWithText(TextFormField, label);
      await tester.ensureVisible(field);
      await tester.enterText(field, '');
    }
    await save(tester);
    for (final key in [
      'year',
      'license_plate',
      'color',
      'engine_cc',
      'owner_name'
    ]) {
      expect(updates.single.containsKey(key), isTrue, reason: key);
      expect(updates.single[key], isNull, reason: key);
      expect(bike[key], isNull, reason: key);
    }
    expect(updates.single['is_primary'], isFalse);

    // Recreate the provider scope so the form is rebuilt from a fresh GET.
    await tester.pumpWidget(const SizedBox.shrink());
    await host(tester);
    await edit(tester);
    for (final label in [
      'Year (optional)',
      'Registration number (optional)',
      'Color (optional)',
      'Engine size (cc) (optional)',
      'Owner name (optional)',
    ]) {
      final field = tester
          .widget<TextFormField>(find.widgetWithText(TextFormField, label));
      expect(field.controller!.text, isEmpty, reason: label);
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('invalid year and cc keep the draft editable until corrected',
      (tester) async {
    await host(tester);
    await edit(tester);
    final year = find.widgetWithText(TextFormField, 'Year (optional)');
    final cc =
        find.widgetWithText(TextFormField, 'Engine size (cc) (optional)');
    await tester.enterText(year, '1e3');
    await tester.ensureVisible(cc);
    await tester.enterText(cc, '10001');
    await save(tester);
    expect(updates, isEmpty);
    expect(find.textContaining('Model year must'), findsOneWidget);
    expect(find.textContaining('Engine size (cc) must'), findsOneWidget);
    expect(tester.widget<TextFormField>(cc).controller!.text, '10001');
    await tester.ensureVisible(year);
    await tester.enterText(year, '1885');
    await tester.ensureVisible(cc);
    await tester.enterText(cc, '1');
    await save(tester);
    expect(updates.single['year'], 1885);
    expect(updates.single['engine_cc'], 1);
  });

  testWidgets('unrelated garage edits preserve all populated optional details',
      (tester) async {
    await host(tester);
    await edit(tester);
    expect(
        tester
            .widget<TextFormField>(
                find.widgetWithText(TextFormField, 'Owner name (optional)'))
            .controller!
            .text,
        'Jamie Rider');
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Model'), 'CB350 RS');
    await save(tester);
    expect(updates.single, containsPair('model', 'CB350 RS'));
    expect(updates.single, containsPair('license_plate', 'KL 01 AB 1234'));
    expect(updates.single, containsPair('color', 'Blue'));
    expect(updates.single, containsPair('engine_cc', 350));
    expect(updates.single, containsPair('owner_name', 'Jamie Rider'));
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'primary selection preserves the saved owner and optional details',
      (tester) async {
    await host(tester);
    await tester.ensureVisible(find.text('Make primary'));
    await tester.tap(find.text('Make primary'));
    await tester.pumpAndSettle();
    expect(updates.single, containsPair('is_primary', true));
    expect(updates.single, containsPair('owner_name', 'Jamie Rider'));
    expect(updates.single, containsPair('engine_cc', 350));
    expect(updates.single, containsPair('license_plate', 'KL 01 AB 1234'));
    expect(updates.single, containsPair('color', 'Blue'));
    expect(find.text('Primary'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
