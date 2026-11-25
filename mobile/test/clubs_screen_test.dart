import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/features/auth/presentation/sign_in_screen.dart';
import 'package:roadsync_mobile/screens/clubs_screen.dart';
import 'package:roadsync_mobile/screens/club_tools/duties_routes.dart';
import 'package:roadsync_mobile/screens/create_ride_screen.dart';
import 'package:roadsync_mobile/services/ride_draft_service.dart';

void main() {
  testWidgets(
      'signed-out discovery shows public names and cannot open a private club roster',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'legacy-fixture'});
    final requests = <http.Request>[];
    ApiClient.client = MockClient((r) async {
      requests.add(r);
      return http.Response(
          jsonEncode({
            'clubs': [
              {
                'id': 'c',
                'name': 'Sunday Riders',
                'my_status': 'NONE',
                'members': [
                  {'display_name': 'Private Member'}
                ]
              }
            ],
            'has_more': false
          }),
          200);
    });
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(home: SignInScreen(onAuthSuccess: () {}))));
    final browse = find.text('Browse riding clubs');
    await tester.ensureVisible(browse);
    await tester.tap(browse);
    await tester.pumpAndSettle();
    expect(find.text('Sunday Riders'), findsOneWidget);
    expect(find.text('Private Member'), findsNothing);
    expect(find.text('My clubs'), findsNothing);
    expect(find.text('Create a club'), findsNothing);
    await tester.tap(find.text('Sunday Riders'));
    await tester.pumpAndSettle();
    expect(requests.length, 1);
    expect(requests.single.url.path, endsWith('/rides/clubs'));
    expect(requests.single.headers.containsKey('authorization'), false);
    await tester.tap(find.text('Sign in to join a club'));
    await tester.pumpAndSettle();
    expect(find.text('Browse riding clubs'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets(
      'ownership is offered until accepted; removed accounts see neither roster nor pending actions',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'fixture'});
    var allowed = true;
    final writes = <http.Request>[];
    ApiClient.client = MockClient((r) async {
      if (r.method != 'GET') writes.add(r);
      return http.Response(
          jsonEncode({
            'id': 'c',
            'name': 'Sunday Riders',
            'my_status': allowed ? 'ACCEPTED' : 'REMOVED',
            'my_role': allowed ? 'MEMBER' : null,
            'my_ownership_offer': allowed,
            'notification_frequency': 'ALL',
            'notices': [],
            'members': [
              {
                'user_id': 'owner',
                'display_name': 'Arun',
                'role': 'OWNER',
                'status': 'ACCEPTED'
              }
            ]
          }),
          200);
    });
    await tester
        .pumpWidget(const MaterialApp(home: ClubWorkspaceScreen(id: 'c')));
    await tester.pumpAndSettle();
    expect(find.text('Accept ownership'), findsOneWidget);
    expect(find.text('Invite rider'), findsNothing);
    expect(find.text('Arun'), findsOneWidget);
    await tester.tap(find.text('Accept ownership'));
    await tester.pumpAndSettle();
    expect(find.text('Accept club ownership?'), findsOneWidget);
    expect(writes, isEmpty);
    await tester.tap(find.text('Back'));
    await tester.pumpAndSettle();
    expect(writes, isEmpty);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pump();
    expect(find.text('Arun'), findsNothing);
    expect(find.text('Accept ownership'), findsNothing);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump();
    expect(find.text('Arun'), findsNothing);
    allowed = false;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(find.text('Membership removed'), findsOneWidget);
    expect(find.text('Arun'), findsNothing);
    expect(find.text('Accept ownership'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets(
      'a saved library route opens an editable private draft without a departure date',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'fixture.eyJzdWIiOiJjbHViLXRlc3QifQ.fixture'});
    final draft = {
      ...emptyRideDraft(),
      'title': 'Coast copy',
      'privacy': 'PRIVATE',
      'description': 'Fuel · North gate (last ridden 2026-11-01)'
    };
    Map? saved;
    ApiClient.client = MockClient((r) async {
      final path = r.url.path;
      final Object? body;
      if (path.endsWith('/routes')) {
        body = [
          {'id': 'r', 'name': 'Coast', 'notes': [], 'revision': 1}
        ];
      } else if (path.endsWith('/duties')) {
        body = {
          'mine': ['ROUTES']
        };
      } else if (path.endsWith('/routes/r/draft')) {
        expect(r.url.queryParameters['expected_revision'], '1');
        body = {'draft': draft};
      } else if (path.endsWith('/me/draft')) {
        if (r.method == 'PUT') saved = jsonDecode(r.body)['draft'];
        body = {'draft': saved, 'revision': saved == null ? 0 : 1};
      } else {
        return http.Response('{}', 404);
      }
      return http.Response(jsonEncode(body), 200);
    });
    await tester.pumpWidget(const ProviderScope(
        child: MaterialApp(home: ClubRoutesScreen(clubId: 'club'))));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Copy to private ride planner'));
    await tester.pumpAndSettle();
    expect(find.byType(CreateRideScreen), findsOneWidget);
    expect(find.text('Coast copy'), findsOneWidget);
    expect(find.text('Fuel · North gate (last ridden 2026-11-01)'),
        findsOneWidget);
    await tester.pump(const Duration(milliseconds: 800));
    await tester.pumpAndSettle();
    expect(saved?['privacy'], 'PRIVATE');
    expect(saved?['departure_date'], '');
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets(
      'copying a club occurrence protects an existing planner draft until replacement is confirmed',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'fixture.eyJzdWIiOiJjbHViLXRlc3QifQ.fixture'});
    var existing = {...emptyRideDraft(), 'title': 'My unfinished ride'};
    var revision = 4;
    final writes = <http.Request>[];
    ApiClient.client = MockClient((r) async {
      if (r.method != 'GET') {
        writes.add(r);
        existing = Map<String, dynamic>.from(jsonDecode(r.body)['draft']);
        revision++;
      }
      return http.Response(
          jsonEncode(
              {'revision': revision, 'draft': existing, 'updated_at': null}),
          200);
    });
    final utc = DateTime.now().toUtc().add(const Duration(days: 5)),
        local = utc.toLocal().toIso8601String();
    final club = {
      ...emptyRideDraft(),
      'title': 'Club date',
      'privacy': 'PRIVATE',
      'scheduled_at': utc.toIso8601String(),
      'departure_date': local.substring(0, 10),
      'departure_time': local.substring(11, 16)
    };
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(home: CreateRideScreen(clubDraft: club))));
    await tester.pumpAndSettle();
    expect(find.text('My unfinished ride'), findsOneWidget);
    expect(writes, isEmpty);
    final use = find.text('Use this club date instead');
    await tester.ensureVisible(use);
    await tester.tap(use);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(writes, isEmpty);
    await tester.tap(use);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Use this route'));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(milliseconds: 700));
    await tester.pumpAndSettle();
    expect(existing['title'], 'Club date');
    expect(existing['privacy'], 'PRIVATE');
    expect(existing['send_invites'], false);
    expect(
        writes.every(
            (r) => r.method == 'PUT' && r.url.path.endsWith('/rides/me/draft')),
        true);
    await tester.pumpWidget(const SizedBox());
  });
}
