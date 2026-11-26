import 'dart:convert';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/screens/club_tools/private_records.dart';
import 'package:roadsync_mobile/screens/club_tools/tool_page.dart';

void main() {
  test('the ledger accepts exact paise up to the server limit', () {
    expect(rupeesToMinor('0.01'), 1);
    expect(rupeesToMinor('25.9'), 2590);
    expect(rupeesToMinor('100000000.00'), 10000000000);
    for (final invalid in ['0', '-1', '1.009', '100000000.01']) {
      expect(() => rupeesToMinor(invalid), throwsFormatException);
    }
  });

  testWidgets('joining an expense requires an explicit action by the rider',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test-token'});
    var joined = false;
    final writes = <String>[];
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/participation')) {
        writes.add(r.method);
        joined = r.method == 'PUT';
        return http.Response('', 204);
      }
      return http.Response(
          jsonEncode({
            'can_manage': false,
            'renewals': [],
            'trips': [
              {'ride_id': 'ride', 'title': 'Sunday ride'}
            ],
            'expenses': [
              {
                'id': 'expense',
                'ride_id': 'ride',
                'created_by': 'leader',
                'amount_minor': 951,
                'label': 'Parking',
                'closed_at': null,
                'shares': [
                  if (joined)
                    {
                      'member_id': 'me',
                      'member_name': 'Me',
                      'amount_minor': 951
                    }
                ]
              }
            ]
          }),
          200);
    });
    await tester.pumpWidget(const MaterialApp(
        home: ClubLedgerScreen(clubId: 'club', userId: 'me')));
    await tester.pumpAndSettle();
    expect(writes, isEmpty);
    expect(find.text('Record renewal'), findsNothing);
    await tester.tap(find.text('Join this expense'));
    await tester.pumpAndSettle();
    expect(find.text('Me · ₹9.51'), findsOneWidget);
    await tester.tap(find.text('Leave expense'));
    await tester.pumpAndSettle();
    expect(writes, ['PUT', 'DELETE']);
    expect(find.text('Me · ₹9.51'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'switching accounts discards an open private form and visible report',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'first'});
    await tester.pumpWidget(MaterialApp(
        home: ToolPage(
            title: 'Reports',
            load: () async => {'description': 'Private report'},
            content: (ctx, data, write) => [
                  Text(data['description']),
                  TextButton(
                      onPressed: () => toolForm(ctx, 'Respond',
                          [const ToolField('reply', 'Private reply')]),
                      child: const Text('Reply'))
                ])));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Reply'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), 'Draft reply');
    await SecureStorage.saveTokens(accessToken: 'second');
    await tester.pumpAndSettle();
    expect(find.text('Draft reply'), findsNothing);
    expect(find.text('Private report'), findsNothing);
    expect(find.text('Reopen this page with your current account.'),
        findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'a slow private refresh finishes and revocation dismisses its open form',
      (tester) async {
    final first = Completer<Json>();
    var requests = 0;
    await tester.pumpWidget(MaterialApp(
        home: ToolPage(
            title: 'Reports',
            load: () {
              requests++;
              if (requests == 1) return first.future;
              throw StateError('Membership revoked');
            },
            content: (ctx, data, write) => [
                  TextButton(
                      onPressed: () => toolForm(ctx, 'Private reviewer', [
                            const ToolField('name', 'Reviewer',
                                options: {'r': 'Private name'})
                          ]),
                      child: const Text('Choose reviewer'))
                ])));
    await tester.pump(const Duration(seconds: 20));
    expect(requests, 1);
    first.complete({});
    await tester.pumpAndSettle();
    await tester.tap(find.text('Choose reviewer'));
    await tester.pumpAndSettle();
    expect(find.text('Private reviewer'), findsOneWidget);
    await tester.pump(const Duration(seconds: 15));
    await tester.pumpAndSettle();
    expect(requests, 2);
    expect(find.text('Private reviewer'), findsNothing);
    expect(find.text('Choose reviewer'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
}
