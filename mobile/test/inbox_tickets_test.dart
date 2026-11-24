import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/messages_screen.dart';
import 'package:roadsync_mobile/screens/tickets_screen.dart';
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

  http.Response reply(Object? data) => http.Response(jsonEncode(data), 200);

  testWidgets(
      'inbox loads more groups and filters unread without sending receipts',
      (tester) async {
    final pages = <String?>[];
    ApiClient.client = MockClient((request) async {
      expect(request.method, 'GET');
      expect(request.url.path, '/api/v1/chat/conversations');
      pages.add(request.url.queryParameters['page']);
      return reply({
        'version': 1,
        'has_more': pages.last == '0',
        'conversations': [
          if (pages.last == '0')
            {
              'ride_id': 'first',
              'title': 'Coastal riders',
              'unread_count': 2,
              'last_message': {
                'sender_name': 'Jamie',
                'content': 'Meet at nine'
              }
            }
          else
            {'ride_id': 'second', 'title': 'Mountain riders', 'unread_count': 0}
        ]
      });
    });
    await host(tester, const MessagesScreen());
    expect(find.text('Coastal riders'), findsOneWidget);
    expect(find.text('Jamie: Meet at nine'), findsOneWidget);
    await tester.ensureVisible(find.text('Load more groups'));
    await tester.tap(find.text('Load more groups'));
    await tester.pumpAndSettle();
    expect(pages, ['0', '1']);
    expect(find.text('Mountain riders'), findsOneWidget);
    await tester.tap(find.text('Unread'));
    await tester.pumpAndSettle();
    expect(find.text('Mountain riders'), findsNothing);
    expect(find.text('Coastal riders'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'missing');
    await tester.pumpAndSettle();
    expect(find.text('No matching conversations'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('inbox retries invalid contract response', (tester) async {
    var valid = false;
    ApiClient.client = MockClient((request) async => reply(valid
        ? {'version': 1, 'has_more': false, 'conversations': []}
        : {'version': 0, 'conversations': []}));
    await host(tester, const MessagesScreen());
    expect(find.text('Couldn’t load messages'), findsOneWidget);
    valid = true;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('Your conversations start here'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'paid and cancelled historical ticket records never provide entry credentials',
      (tester) async {
    ApiClient.client = MockClient((request) async {
      expect(request.url.path, '/api/v1/users/me/tickets');
      return reply([
        {
          'id': 'paid',
          'event_id': 'event',
          'status': 'PAID',
          'qr_code_hash': 'paid-secret',
          'price_paid': 10,
          'purchase_date': '2026-11-10T09:00:00Z'
        },
        {
          'id': 'cancelled',
          'event_id': 'event',
          'status': 'CANCELLED',
          'qr_code_hash': 'cancelled-secret',
          'price_paid': 10
        }
      ]);
    });
    await host(tester, const TicketsScreen());
    expect(find.byType(QrImageView), findsNothing);
    expect(find.text('Scan for entry'), findsNothing);
    await tester.drag(find.byType(ListView), const Offset(0, -500));
    await tester.pumpAndSettle();
    expect(
        find.textContaining('paid-event entry pass unavailable'), findsWidgets);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'tickets recover from error and accept null empty-list backend response',
      (tester) async {
    var failed = true;
    ApiClient.client = MockClient(
        (request) async => failed ? http.Response('{}', 503) : reply(null));
    await host(tester, const TicketsScreen());
    expect(find.text('Couldn’t load tickets'), findsOneWidget);
    failed = false;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('No tickets yet'), findsOneWidget);
  });
}
