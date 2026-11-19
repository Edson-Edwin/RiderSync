import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/contact_phone.dart';
import 'package:roadsync_mobile/features/auth/domain/password_policy.dart';
import 'package:roadsync_mobile/screens/garage_screen.dart';
import 'package:roadsync_mobile/screens/emergency_sos_screen.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

void main() {
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'access'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() => ApiClient.client.close());
  Future<void> host(WidgetTester tester, Widget page) async {
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(theme: AppTheme.lightTheme, home: page)));
    await tester.pumpAndSettle();
  }

  test('password policy matches backend Unicode and BCrypt boundaries', () {
    expect(passwordPolicyError('abc123'), isNull);
    expect(passwordPolicyError('     '), isNotNull);
    expect(passwordPolicyError('\u2000' * 6), isNotNull);
    expect(passwordPolicyError('a' * 72), isNull);
    expect(passwordPolicyError('a' * 73), isNotNull);
    expect(passwordPolicyError('😀' * 18), isNull);
    expect(passwordPolicyError('😀' * 19), isNotNull);
  });

  testWidgets(
      'garage edit persists values and primary selection preserves bike',
      (tester) async {
    var bike = <String, dynamic>{
      'id': 'bike',
      'make': 'Honda',
      'model': 'CB350',
      'year': 2024,
      'engine_cc': 350,
      'is_primary': false
    };
    final updates = <Map<String, dynamic>>[];
    ApiClient.client = MockClient((request) async {
      if (request.method == 'PUT') {
        expect(request.url.path, '/api/v1/users/me/motorcycles/bike');
        final data = jsonDecode(request.body) as Map<String, dynamic>;
        updates.add(data);
        bike = {...bike, ...data};
        return http.Response(jsonEncode(bike), 200);
      }
      return http.Response(jsonEncode([bike]), 200);
    });
    await host(tester, const GarageScreen());
    await tester.tap(find.byTooltip('Edit motorcycle'));
    await tester.pumpAndSettle();
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Model'), 'CB500');
    await tester.ensureVisible(find.text('Save'));
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(updates.single['model'], 'CB500');
    expect(updates.single['year'], 2024);
    await tester.ensureVisible(find.text('Make primary'));
    await tester.tap(find.text('Make primary'));
    await tester.pumpAndSettle();
    expect(updates.last['is_primary'], true);
    expect(updates.last['year'], 2024);
    expect(updates.last['engine_cc'], 350);
    expect(find.text('Primary'), findsOneWidget);
    expect(find.text('Make primary'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('garage accepts an electric bike without a year or displacement',
      (tester) async {
    var created = false;
    ApiClient.client = MockClient((request) async {
      if (request.method == 'POST') {
        created = true;
        final data = jsonDecode(request.body) as Map<String, dynamic>;
        expect(data['year'], isNull);
        expect(data['engine_cc'], isNull);
        return http.Response(jsonEncode({...data, 'id': 'electric-bike'}), 201);
      }
      return http.Response('[]', 200);
    });
    await host(tester, const GarageScreen());
    await tester.tap(find.text('Add motorcycle').first);
    await tester.pumpAndSettle();
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Brand'), 'Honda');
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Model'), 'CB350');
    await tester.ensureVisible(find.text('Save'));
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(created, isTrue);
    expect(find.text('Add your motorcycle'), findsNothing);
  });

  testWidgets('safety contact editing updates the existing contact',
      (tester) async {
    var contact = <String, dynamic>{
      'id': 'contact',
      'name': 'Jamie',
      'relationship': 'Friend',
      'phone_number': '+919876543210'
    };
    Map<String, dynamic>? saved;
    ApiClient.client = MockClient((request) async {
      if (request.method == 'PUT') {
        expect(request.url.path, '/api/v1/users/me/emergency-contacts/contact');
        saved = jsonDecode(request.body) as Map<String, dynamic>;
        contact = {...contact, ...saved!};
        return http.Response(jsonEncode(contact), 200);
      }
      return http.Response(jsonEncode([contact]), 200);
    });
    await host(tester, const EmergencySosScreen());
    await tester.ensureVisible(find.byTooltip('Edit contact'));
    await tester.tap(find.byTooltip('Edit contact'));
    await tester.pumpAndSettle();
    final phone = find.widgetWithText(TextFormField, 'Phone number');
    await tester.enterText(phone, 'wrong9876543211');
    await tester.ensureVisible(find.text('Save'));
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(find.text(invalidPhone), findsOneWidget);
    expect(saved, isNull);
    expect(find.text('Jamie'), findsWidgets);
    await tester.enterText(phone, '98765-43211');
    await tester.ensureVisible(find.text('Save'));
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(saved?['name'], 'Jamie');
    expect(saved?['phone_number'], '+919876543211');
    expect(find.textContaining('+919876543211'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('legacy invalid contact cannot dial and duplicate stays editable',
      (tester) async {
    var writes = 0;
    ApiClient.client = MockClient((request) async {
      if (request.method != 'GET') writes++;
      return http.Response(
          jsonEncode([
            {
              'id': 'bad',
              'name': 'Old',
              'relationship': 'Friend',
              'phone_number': 'bad9876543210'
            },
            {
              'id': 'valid',
              'name': 'Sam',
              'relationship': 'Friend',
              'phone_number': '09876543210'
            }
          ]),
          200);
    });
    await host(tester, const EmergencySosScreen());
    expect(
        tester
            .widget<FilledButton>(
                find.widgetWithText(FilledButton, 'Edit number to call'))
            .onPressed,
        isNull);
    await tester.tap(find.byTooltip('Add safety contact'));
    await tester.pumpAndSettle();
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Name'), 'New rider');
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Relationship'), 'Friend');
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Phone number'), '+91 98765 43210');
    await tester.ensureVisible(find.text('Save'));
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(find.text(duplicatePhone), findsOneWidget);
    expect(find.text('New rider'), findsOneWidget);
    expect(writes, 0);
  });
  testWidgets(
      'primary motorcycle actions fit a narrow phone with enlarged text',
      (tester) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    ApiClient.client = MockClient((request) async => http.Response(
        jsonEncode([
          {
            'id': 'bike',
            'make': 'Honda',
            'model': 'CB350',
            'year': 2024,
            'is_primary': true
          }
        ]),
        200));
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme,
            builder: (context, child) => MediaQuery(
                data: MediaQuery.of(context)
                    .copyWith(textScaler: const TextScaler.linear(2)),
                child: child!),
            home: const GarageScreen())));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.byTooltip('Edit motorcycle'), 150,
        scrollable: find.byType(Scrollable).first);
    await tester.pumpAndSettle();
    expect(find.byTooltip('Edit motorcycle'), findsOneWidget);
    expect(find.byTooltip('Remove motorcycle'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
