import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/club_tools/duties_routes.dart';
import 'package:roadsync_mobile/screens/club_tools/polls.dart';
import 'package:roadsync_mobile/screens/club_tools/tool_page.dart';

http.Response reply(Object value) => http.Response(jsonEncode(value), 200);

void main() {
  setUp(() =>
      FlutterSecureStorage.setMockInitialValues({'access_token': 'fixture'}));
  testWidgets(
      'officers can reach the 51st audit entry and return to the latest entries',
      (tester) async {
    final cursors = <String?>[];
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/duties')) {
        final before = r.url.queryParameters['before'];
        cursors.add(before);
        final indices = before == null ? List.generate(50, (i) => 51 - i) : [1];
        return reply({
          'mine': [],
          'audit': [
            for (final i in indices)
              {
                'id': i,
                'actor_name': 'Officer $i',
                'target_name': 'Member',
                'action': 'ASSIGNED',
                'duty': 'ROUTES',
                'changed_at': '2030-01-01T00:00:00Z'
              }
          ]
        });
      }
      if (r.url.path.endsWith('/volunteers')) return reply([]);
      return reply({'id': 'club', 'name': 'Riders', 'my_status': 'ACCEPTED'});
    });
    await tester.pumpWidget(const MaterialApp(
        home: ClubDutiesScreen(clubId: 'club', userId: 'me')));
    await tester.pumpAndSettle();
    final scroll = tester.state<ScrollableState>(find.byType(Scrollable).first);
    scroll.position.jumpTo(scroll.position.maxScrollExtent);
    await tester.pumpAndSettle();
    expect(find.text('Older changes').hitTestable(), findsOneWidget);
    await tester.tap(find.text('Older changes'));
    await tester.pumpAndSettle();
    expect(cursors, [null, '2']);
    expect(find.textContaining('Officer 1 ·'), findsOneWidget);
    expect(find.textContaining('Officer 2 ·'), findsNothing);
    await tester.tap(find.text('Latest changes'));
    await tester.pumpAndSettle();
    expect(cursors.last, isNull);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'a club member can submit availability and view the confirmed poll choice',
      (tester) async {
    Map? vote;
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/polls')) {
        return reply({
          'polls': [
            {'id': 'p', 'title': 'Sunday ride', 'status': 'OPEN'}
          ]
        });
      }
      if (r.url.path.endsWith('/response')) {
        vote = jsonDecode(r.body);
        return reply({});
      }
      return reply({
        'poll': {
          'title': 'Sunday ride',
          'status': vote == null ? 'OPEN' : 'CONFIRMED'
        },
        'departures': ['2030-01-01T10:00:00Z', '2030-01-01T12:00:00Z'],
        'departure_votes': [1, 0],
        'routes': ['Hill road', 'Coast road'],
        'route_votes': [1, 0],
        'chosen_route': 0,
        'chosen_departure': 0,
        'my_response': {
          'decision': 'VOTE',
          'available_departures': [0],
          'route_choice': 0
        }
      });
    });
    await tester.pumpWidget(MaterialApp(
        navigatorObservers: [toolRouteObserver],
        home: const ClubPollsScreen(clubId: 'club')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sunday ride'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Update response'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(vote, {
      'decision': 'VOTE',
      'available_departures': [0],
      'route_choice': 0
    });
    expect(find.textContaining('Confirmed plan ·'), findsOneWidget);
    expect(find.textContaining('· Hill road'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
}
