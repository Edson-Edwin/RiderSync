// This is a basic Flutter widget test.
//
// To perform an interaction with a widget in your test, use the WidgetTester
// utility in the flutter_test package. For example, you can send tap and scroll
// gestures. You can also use WidgetTester to find child widgets in the widget
// tree, read text, and verify that the values of widget properties are correct.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/main_navigation_screen.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:roadsync_mobile/main.dart';

void main() {
  testWidgets('RiderSync App smoke test', (WidgetTester tester) async {
    FlutterSecureStorage.setMockInitialValues({});
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const ProviderScope(child: RiderSyncApp()));
    expect(find.byType(RiderSyncApp), findsOneWidget);
  });
  testWidgets('changing credentials dismisses private routes and dialogs',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'first-account-fixture'});
    final original = ApiClient.client;
    ApiClient.client = MockClient((_) async => http.Response('{}', 200));
    addTearDown(() {
      ApiClient.client.close();
      ApiClient.client = original;
    });
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const ProviderScope(child: RiderSyncApp()));
    await tester.pumpAndSettle();
    expect(find.byType(MainNavigationScreen), findsOneWidget);
    final navigator = tester.state<NavigatorState>(find.byType(Navigator));
    navigator.push(MaterialPageRoute<void>(
        builder: (_) => const Scaffold(body: Text('Saved stop'))));
    await tester.pumpAndSettle();
    showDialog<void>(
        context: tester.element(find.text('Saved stop')),
        builder: (_) => const AlertDialog(title: Text('Private contact')));
    await tester.pumpAndSettle();
    await SecureStorage.saveTokens(
        accessToken: 'renewed-fixture', renewing: true);
    await tester.pump();
    expect(find.text('Private contact'), findsOneWidget);
    await SecureStorage.saveTokens(accessToken: 'next-account-fixture');
    await tester.pumpAndSettle();
    expect(find.text('Private contact'), findsNothing);
    expect(find.text('Saved stop', skipOffstage: false), findsNothing);
  });
}
