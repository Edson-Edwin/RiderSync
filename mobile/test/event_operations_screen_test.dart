import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/event_operations_screen.dart';

void main() {
  const code = 'RS1-3f2b2670-4801-49c1-8cd6-8bc596c56e18';
  setUp(() {
    final claims =
        base64Url.encode(utf8.encode('{"sub":"user-1"}')).replaceAll('=', '');
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'head.$claims.sig'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() => ApiClient.client.close());
  http.Response ok(Object data) => http.Response(jsonEncode(data), 200);
  testWidgets(
      'free pass shows the exact server credential as QR and readable code',
      (tester) async {
    ApiClient.client = MockClient((r) async {
      expect(r.method, 'GET');
      expect(r.url.path, endsWith('/events/e/ops/pass'));
      return ok({'code': code, 'guest_ref': 'G-1234-5678-90AB'});
    });
    await tester.pumpWidget(const MaterialApp(
        home: EventEntryPassScreen(eventId: 'e', title: 'Club ride')));
    await tester.pumpAndSettle();
    expect(find.text(code), findsOneWidget);
    expect(find.byType(QrImageView), findsOneWidget);
    expect(find.text('G-1234-5678-90AB'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets(
      'waitlisted guests can show an event reference without requesting an entry pass',
      (tester) async {
    ApiClient.client = MockClient((r) async {
      expect(r.url.path, endsWith('/ops/me'));
      return ok({'role': 'NONE', 'guest_ref': 'G-1234-5678-90AB'});
    });
    await tester.pumpWidget(const MaterialApp(
        home: EventEntryPassScreen(
            eventId: 'e', title: 'Kochi', referenceOnly: true)));
    await tester.pumpAndSettle();
    expect(find.text('G-1234-5678-90AB'), findsOneWidget);
    expect(find.byType(QrImageView), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets(
      'volunteers see only door tools and distinguish a repeated admission',
      (tester) async {
    final paths = <String>[];
    ApiClient.client = MockClient((r) async {
      paths.add(r.url.path);
      if (r.url.path.endsWith('/ops/me')) return ok({'role': 'CHECK_IN'});
      if (r.url.path.endsWith('/ops/check-in'))
        return ok({'status': 'ALREADY_ADMITTED'});
      throw StateError('Unexpected permission ${r.url.path}');
    });
    await tester.pumpWidget(const MaterialApp(
        home: EventOperationsScreen(eventId: 'e', title: 'Kochi')));
    await tester.pumpAndSettle();
    expect(find.text('Guests'), findsNothing);
    expect(find.text('Invite event staff'), findsNothing);
    expect(find.text('Copy guest CSV'), findsNothing);
    await tester.enterText(find.byType(TextField), code);
    final check = find.text('Check admission online');
    await tester.ensureVisible(check);
    await tester.tap(check);
    await tester.pumpAndSettle();
    expect(find.text('Already admitted. Do not admit a second time.'),
        findsOneWidget);
    expect(paths.where((p) => p.endsWith('/check-in')).length, 1);
    await tester.pumpWidget(const SizedBox());
  });
}
