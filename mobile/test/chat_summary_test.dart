import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/models/chat_summary.dart';
import 'package:roadsync_mobile/screens/chat_summary_screen.dart';
import 'package:roadsync_mobile/screens/messages_screen.dart';

Map<String, dynamic> snapshot(String scope) => {
      'version': 1,
      'snapshot_id': 'a' * 64,
      'ride_id': 'ride',
      'scope': scope,
      'message_count': 2,
      'verification': 'PASS',
      'highlights': [
        {
          'category': 'correction',
          'text': 'Gate B at seven',
          'source_ids': ['update']
        }
      ],
      'tasks': [
        {
          'task': 'bring the pump',
          'owner': 'Ana',
          'deadline': 'Friday',
          'status': 'requested',
          'source_ids': ['task']
        }
      ],
      'sources': [
        {
          'id': 'update',
          'sender_name': 'Lee',
          'text': 'Correction: Gate B at seven.'
        },
        {
          'id': 'task',
          'sender_name': 'Lee',
          'text': 'Ana, please bring the pump by Friday.'
        }
      ]
    };

void main() {
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'rider'});
    ApiClient.setBaseUrl('https://fixture.invalid/api/v1');
  });
  tearDown(() => ApiClient.client.close());

  test(
      'requires a matching snapshot and citations and suppresses failed verification',
      () {
    final bad = snapshot('unread')..['sources'] = [];
    expect(() => ChatSummary.fromJson(bad, 'ride', SummaryScope.unread),
        throwsFormatException);
    expect(
        () => ChatSummary.fromJson(
            snapshot('recent'), 'ride', SummaryScope.unread),
        throwsFormatException);
    bad['verification'] = 'FAIL';
    expect(ChatSummary.fromJson(bad, 'ride', SummaryScope.unread).highlights,
        isEmpty);
  });
  test('conditional refresh requires the same snapshot and scope', () {
    final full = snapshot('recent');
    final previous = ChatSummary.fromJson(full, 'ride', SummaryScope.recent);
    final ack = {...full, 'unchanged': true}..remove('verification');
    expect(
        ChatSummary.fromJson(ack, 'ride', SummaryScope.recent,
            previous: previous),
        same(previous));
    expect(
        () => ChatSummary.fromJson(
            {...ack, 'snapshot_id': 'f' * 64}, 'ride', SummaryScope.recent,
            previous: previous),
        throwsFormatException);
    expect(
        () => ChatSummary.fromJson(ack, 'ride', SummaryScope.unread,
            previous: previous),
        throwsFormatException);
  });
  testWidgets(
      'opens unread summary from the inbox without reading history and removes it on revocation',
      (t) async {
    final scopes = <String>[];
    var denied = false;
    ApiClient.client = MockClient((r) async {
      expect(r.method, 'GET');
      if (r.url.path.endsWith('/chat/conversations')) {
        return http.Response(
            jsonEncode({
              'version': 1,
              'has_more': false,
              'conversations': [
                {'ride_id': 'ride', 'title': 'Club ride', 'unread_count': 2}
              ]
            }),
            200);
      }
      expect(r.url.path, '/api/v1/chat/messages');
      final scope = r.url.queryParameters['summary']!;
      scopes.add(scope);
      return denied
          ? http.Response('{}', 403)
          : http.Response(jsonEncode(snapshot(scope)), 200);
    });
    await t.pumpWidget(const MaterialApp(home: MessagesScreen()));
    await t.pumpAndSettle();
    await t.tap(find.text('Summarize unread'));
    await t.pumpAndSettle();
    expect(scopes, ['unread']);
    expect(find.text('Requested · Ana · Due Friday'), findsOneWidget);
    await t.tap(find.text('Gate B at seven'));
    await t.pumpAndSettle();
    expect(find.text('Correction: Gate B at seven.'), findsOneWidget);
    await t.tap(find.text('Recent messages'));
    await t.pumpAndSettle();
    expect(scopes, ['unread', 'recent']);
    denied = true;
    await t.pump(const Duration(seconds: 11));
    await t.pumpAndSettle();
    expect(find.text('Couldn’t load summary'), findsOneWidget);
    expect(find.text('Gate B at seven'), findsNothing);
    await t.pumpWidget(const SizedBox());
  });
  testWidgets(
      'backgrounding clears private points and resume takes a fresh snapshot',
      (t) async {
    final seen = <String?>[];
    ApiClient.client = MockClient((r) async {
      seen.add(r.url.queryParameters['known_snapshot']);
      return http.Response(jsonEncode(snapshot('recent')), 200);
    });
    await t.pumpWidget(const MaterialApp(
        home: ChatSummaryScreen(
            rideId: 'ride', initialScope: SummaryScope.recent)));
    await t.pumpAndSettle();
    await t.pump(const Duration(seconds: 11));
    await t.pumpAndSettle();
    expect(seen, [null, 'a' * 64]);
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await t.pump();
    expect(find.text('Gate B at seven'), findsNothing);
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await t.pumpAndSettle();
    expect(seen, [null, 'a' * 64, null]);
    expect(find.text('Gate B at seven'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
  });
  testWidgets('account switching discards late summary and quoted messages',
      (t) async {
    final wait = Completer<http.Response>();
    ApiClient.client = MockClient((_) => wait.future);
    await t.pumpWidget(const MaterialApp(
        home: ChatSummaryScreen(
            rideId: 'ride', initialScope: SummaryScope.recent)));
    await t.pump();
    await SecureStorage.saveTokens(accessToken: 'another-rider');
    wait.complete(http.Response(jsonEncode(snapshot('recent')), 200));
    await t.pumpAndSettle();
    expect(find.text('Reopen chat from the current account.'), findsOneWidget);
    expect(find.text('Gate B at seven'), findsNothing);
    await t.pumpWidget(const SizedBox());
  });
}
