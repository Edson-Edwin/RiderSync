import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/screens/rental_handover_screen.dart';

void main() {
  const screen = MaterialApp(home: RentalHandoverScreen(bookingId: 'booking'));
  final previous = ApiClient.client;
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'signed-in'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() {
    ApiClient.client.close();
    ApiClient.client = previous;
  });
  http.Response ok(Object value) => http.Response(jsonEncode(value), 200);

  testWidgets(
      'a lost dispute reply acknowledgment keeps the text and request ID',
      (tester) async {
    final calls = <http.Request>[];
    ApiClient.client = MockClient((request) async {
      if (request.method == 'GET')
        return ok({
          'role': 'RENTER',
          'bookingStatus': 'PENDING',
          'revisions': [],
          'dispute': {'caseId': 'same-case', 'status': 'OPEN', 'history': []}
        });
      calls.add(request);
      if (calls.length == 1)
        throw http.ClientException('Dropped after committing');
      return http.Response('', 204);
    });
    await tester.pumpWidget(screen);
    await tester.pumpAndSettle();
    final add = find.text('Add response');
    await tester.ensureVisible(add);
    await tester.tap(add);
    await tester.pumpAndSettle();
    await tester.enterText(
        find.byType(TextField), 'The pickup photo shows the existing damage.');
    await tester.pump();
    await tester.tap(find.text('Submit'));
    await tester.pumpAndSettle();
    expect(calls, hasLength(1));
    expect(find.text('The pickup photo shows the existing damage.'),
        findsOneWidget);
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(calls.length, 2);
    expect(calls.last.url, calls.first.url);
    expect(calls.last.body, calls.first.body);
    expect(find.text('Retry'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  for (final switchAccount in [false, true]) {
    testWidgets(
        switchAccount
            ? 'changing accounts dismisses the private editor'
            : 'evidence expiry dismisses the private editor', (tester) async {
      final until = DateTime.now()
          .toUtc()
          .add(const Duration(minutes: 10))
          .toIso8601String();
      int summaries = 0;
      ApiClient.client = MockClient((request) async {
        if (request.url.path.endsWith('/photos'))
          return ok({
            'photos': [
              {'id': 'private', 'bound': true}
            ]
          });
        if (request.url.path.endsWith('/photos/private'))
          return ok({
            'id': 'private',
            'contentType': 'image/png',
            'data':
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC'
          });
        summaries++;
        return ok({
          'role': 'OWNER',
          'bookingStatus': 'ACTIVE',
          'evidenceExpired': summaries > 1,
          'expiresAt': until,
          'revisions': []
        });
      });
      await tester.pumpWidget(screen);
      await tester.pumpAndSettle();
      final edit = find.text('Record pickup');
      await tester.ensureVisible(edit);
      await tester.tap(edit);
      await tester.pumpAndSettle();
      expect(find.text('Included equipment'), findsOneWidget);
      final preview = find.text('Earlier photo 1');
      await tester.ensureVisible(preview);
      await tester.tap(preview);
      await tester.pumpAndSettle();
      expect(find.text('Condition photo'), findsOneWidget);
      if (switchAccount) {
        await SecureStorage.saveTokens(accessToken: 'replacement');
      } else {
        await tester.pump(const Duration(minutes: 11));
      }
      await tester.pumpAndSettle();
      expect(find.text('Condition photo'), findsNothing);
      expect(find.text('Included equipment'), findsNothing);
      expect(
          find.text(switchAccount
              ? 'Reopen this booking with the current account.'
              : 'The retention period for this evidence has ended.'),
          findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });
  }
}
