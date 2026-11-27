import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/screens/ride_details_tabs/discussion_tab.dart';
import 'package:roadsync_mobile/services/chat_service.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

Map<String, dynamic> message(int sequence) => {
      'id': 'message-$sequence',
      'sequence': '$sequence',
      'sender_id': 'friend',
      'content': 'Message $sequence',
      'timestamp': '2026-11-12T10:00:00Z',
      'read_by_me': false,
    };
Map<String, dynamic> page(int first, int last, {bool more = true}) => {
      'messages': [for (var i = first; i <= last; i++) message(i)],
      'has_more': more,
      'cleared_through': '0',
    };

void main() {
  test('latest polls keep the earliest loaded cursor and merge duplicate IDs',
      () {
    final history = ChatMessageWindow();
    history.merge(page(101, 150));
    history.merge(page(51, 100), older: true);
    history.merge(page(140, 189));
    expect(history.before, '51');
    expect(history.messages.length, 139);
    expect(history.messages.map((m) => m['id']).toSet().length, 139);
    expect(history.hasMore, isTrue);
  });

  test('all earlier pages remain reachable with at most 250 retained messages',
      () {
    final history = ChatMessageWindow();
    history.merge(page(451, 500));
    for (var first = 401; first >= 1; first -= 50) {
      history.merge(page(first, first + 49, more: first > 1), older: true);
      expect(history.before, '$first');
      expect(
          history.messages.length, lessThanOrEqualTo(ChatMessageWindow.limit));
      history.merge(page(501, 550));
      expect(history.before, '$first');
      expect(
          history.messages.length, lessThanOrEqualTo(ChatMessageWindow.limit));
    }
    expect(history.hasMore, isFalse);
  });

  test('server clear watermark removes cached history and cannot go backwards',
      () {
    final history = ChatMessageWindow();
    history.merge(page(1, 50));
    history.merge({...page(45, 60), 'cleared_through': '49'});
    expect(history.before, '50');
    history.merge(page(1, 49), older: true);
    expect(history.before, '50');
  });

  test('message sequences preserve ordering beyond JavaScript safe integers',
      () {
    final history = ChatMessageWindow();
    history.merge({
      'messages': [
        {...message(1), 'sequence': '9007199254740993'},
        {...message(2), 'sequence': '9007199254740992'},
      ]
    });
    expect(history.before, '9007199254740992');
  });

  TestWidgetsFlutterBinding.ensureInitialized();
  http.Response response(Object data) => http.Response(jsonEncode(data), 200);
  final ride = RideModel(id: 'ride', title: 'Ride chat', creatorId: 'owner');
  Future<http.Response> other(http.Request request) async {
    if (request.url.path.endsWith('/users/me')) {
      return response(
          {'id': 'me', 'email': 'me@example.com', 'full_name': 'Me'});
    }
    return response([]);
  }

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() {
    ApiClient.client.close();
    ApiClient.onSessionExpired = null;
  });
  Future<void> host(WidgetTester tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: Scaffold(body: DiscussionTab(ride: ride)))));
    await tester.pumpAndSettle();
  }

  testWidgets(
      'a rider privately reports another rider’s message and receives its case ID',
      (tester) async {
    final reports = <Map>[];
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/chat/messages')) {
        return response({
          'messages': [
            message(1),
            {...message(2), 'sender_id': 'me'}
          ],
          'has_more': false
        });
      }
      if (request.url.path.endsWith('/support-cases')) {
        expect(request.method, 'POST');
        reports.add(jsonDecode(request.body) as Map);
        return response({'id': 'case-fixture', 'status': 'OPEN'});
      }
      return other(request);
    });
    await host(tester);
    expect(find.byTooltip('Report message'), findsOneWidget);
    await tester.tap(find.byTooltip('Report message'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Submit report'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Describe what happened'), findsOneWidget);
    expect(reports, isEmpty);
    await tester.enterText(
        find.descendant(
            of: find.byType(AlertDialog), matching: find.byType(TextField)),
        'Review this message.');
    await tester.tap(find.text('Submit report'));
    await tester.pumpAndSettle();
    expect(reports.single, {
      'category': 'MODERATION',
      'subject': 'Ride chat message',
      'reference_type': 'MESSAGE',
      'reference_id': 'message-1',
      'description': 'Review this message.'
    });
    expect(find.text('Open support case case-fixture'), findsOneWidget);
    expect(find.text('Submit report'), findsNothing);
    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'earlier messages request the sequence cursor and survive a latest poll',
      (tester) async {
    String? requestedBefore;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/chat/receipts')) {
        return response({'updated': 1});
      }
      if (request.url.path.endsWith('/chat/messages')) {
        requestedBefore = request.url.queryParameters['before_sequence'];
        return response(
            requestedBefore == null ? page(3, 4) : page(1, 2, more: false));
      }
      return other(request);
    });
    await host(tester);
    await tester.tap(find.text('Load earlier messages'));
    await tester.pumpAndSettle();
    expect(requestedBefore, '3');
    expect(find.text('Message 1'), findsOneWidget);
    await tester.pump(const Duration(seconds: 6));
    await tester.pumpAndSettle();
    expect(find.text('Message 1'), findsOneWidget);
    expect(find.text('Back to latest messages'), findsOneWidget);
    await tester.tap(find.text('Back to latest messages'));
    await tester.pumpAndSettle();
    expect(find.text('Message 1'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'read receipts only acknowledge messages intersecting the viewport',
      (tester) async {
    final read = <String>{};
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/chat/receipts')) {
        final body = jsonDecode(request.body);
        expect(body['state'], 'read');
        read.addAll((body['message_ids'] as List).cast<String>());
        return response({'updated': 1});
      }
      if (request.url.path.endsWith('/chat/messages')) {
        return response(page(1, 50));
      }
      return other(request);
    });
    await host(tester);
    await tester.pump(const Duration(milliseconds: 250));
    await tester.pumpAndSettle();
    expect(read, contains('message-50'));
    expect(read, isNot(contains('message-1')));
    expect(read.length, lessThan(50));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('offscreen cached chat does not acknowledge read receipts',
      (tester) async {
    var receipts = 0;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/chat/receipts')) {
        receipts++;
        return response({'updated': 1});
      }
      if (request.url.path.endsWith('/chat/messages')) {
        return response(page(1, 1));
      }
      return other(request);
    });
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: Scaffold(
                body: Transform.translate(
                    offset: const Offset(2000, 0),
                    child: DiscussionTab(ride: ride))))));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pumpAndSettle();
    expect(receipts, 0);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'retrying an uncertain send reuses its key, the next send gets a new key',
      (tester) async {
    final keys = <String?>[];
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/chat/messages')) {
        if (request.method == 'POST') {
          keys.add(request.headers['Idempotency-Key']);
          return keys.length == 1
              ? http.Response('<html>temporary fallback</html>', 200)
              : response({'id': 'sent'});
        }
        return response({'messages': [], 'has_more': false});
      }
      return other(request);
    });
    await host(tester);
    await tester.enterText(find.byType(TextField), 'Meet at the start');
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Message not sent.'), findsOneWidget);
    expect(find.byType(SnackBar), findsNothing);
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Next message');
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();
    expect(keys.length, 3);
    expect(keys[0], isNotEmpty);
    expect(keys[1], keys[0]);
    expect(keys[2], isNot(keys[0]));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('revoked access clears cached messages and disables sending',
      (tester) async {
    var denied = false;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/chat/messages')) {
        return denied
            ? http.Response('{"message":"Membership required"}', 403)
            : response(page(1, 1, more: false));
      }
      if (request.url.path.endsWith('/chat/receipts')) {
        return response({'updated': 1});
      }
      return other(request);
    });
    await host(tester);
    expect(find.text('Message 1'), findsOneWidget);
    denied = true;
    await tester.pump(const Duration(seconds: 6));
    await tester.pumpAndSettle();
    expect(find.text('Message 1'), findsNothing);
    expect(tester.widget<TextField>(find.byType(TextField)).enabled, isFalse);
    expect(
        tester
            .widget<IconButton>(
                find.widgetWithIcon(IconButton, Icons.arrow_upward))
            .onPressed,
        isNull);
    await tester.pumpWidget(const SizedBox());
  });
}
