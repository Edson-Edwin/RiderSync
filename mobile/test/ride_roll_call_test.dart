import 'dart:async';
import 'dart:convert';
import 'dart:io' show gzip;
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/models/roll_call_model.dart';
import 'package:roadsync_mobile/screens/ride_details_tabs/details_tab.dart';
import 'package:roadsync_mobile/screens/ride_roll_call_screen.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final ride = RideModel(id: 'ride', title: 'Sunrise ride', creatorId: 'owner');
  Map<String, dynamic> member(String id,
          {String rsvp = 'GOING',
          bool departed = false,
          bool left = false,
          bool current = false,
          bool active = true}) =>
      {
        'user_id': id,
        'rsvp': rsvp,
        'departure_confirmed': departed,
        'checkpoint_confirmed': current,
        'finished': false,
        'left_early': left,
        'membership_active': active,
        'last_seen_at': null,
      };
  Map<String, dynamic> snapshot(
          {required List<Map> people,
          bool manager = false,
          String phase = 'DEPARTURE',
          int revision = 1,
          String? name,
          String status = 'ACTIVE',
          List<Map> history = const []}) =>
      {
        'enabled': true,
        'phase': phase,
        'checkpoint_name': name,
        'can_manage': manager,
        'ride_status': status,
        'revision': revision,
        'members': people,
        'history': history,
      };
  http.Response json(Object data) => http.Response(jsonEncode(data), 200);
  const mode = String.fromEnvironment('ROLL_CALL_NAMES_READ_MODE');
  final namesPath = switch (mode) {
    'graphql' => '/api/v1/rides/graphql',
    'rest' => '/api/v1/rides/ride/participant-names',
    _ => '/api/v1/rides/ride/participants',
  };
  http.Response nameResponse(http.Request request, List<Map> rows) {
    expect(request.method, mode == 'graphql' ? 'POST' : 'GET');
    if (mode == 'graphql') {
      expect(jsonDecode(request.body), {
        'operationName': 'RollCallNames',
        'variables': {'rideId': 'ride'}
      });
      return json({
        'data': {'participants': rows}
      });
    }
    return json(rows);
  }

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() => ApiClient.client.close());

  test('late RSVP excuses only departure and old GPS never confirms attendance',
      () {
    final late = RollCallMember.fromJson({
      ...member('rider', rsvp: 'LATE'),
      'last_seen_at': '2026-11-19T09:35:00Z'
    });
    expect(late.status('DEPARTURE'), 'Joining late');
    expect(late.status('CHECKPOINT'), 'Awaiting confirmation');
    expect(late.status('FINISH'), 'Awaiting confirmation');
    expect(late.lastSeenLabel(DateTime.parse('2026-11-19T09:57:00Z')),
        'Last seen 22m ago');
    expect(late.lastSeenLabel(DateTime.parse('2026-11-19T09:34:00Z')),
        'Last seen time unavailable');
  });

  testWidgets(
      'member enters from ride overview and confirms the current stage separately from RSVP',
      (tester) async {
    var checked = false;
    ApiClient.client = MockClient((req) async {
      expect(
          req.url.path,
          req.method == 'POST'
              ? '/api/v1/rides/ride/roll-call/actions'
              : '/api/v1/rides/ride/roll-call');
      if (req.method == 'POST') {
        expect(jsonDecode(req.body), {'revision': 1, 'action': 'CONFIRM'});
        checked = true;
      }
      return json(snapshot(
          people: [member('me', current: checked)],
          phase: 'CHECKPOINT',
          name: 'Fuel stop',
          revision: checked ? 2 : 1));
    });
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(body: DetailsTab(ride: ride, memberId: 'me'))));
    await tester.tap(find.text('Ride roll call'));
    await tester.pumpAndSettle();
    expect(find.text('Your RSVP · Going'), findsOneWidget);
    expect(find.text('Your status · Awaiting confirmation'), findsOneWidget);
    expect(find.text('Open final check-out'), findsNothing);
    await tester.tap(find.text('Check in at this stop'));
    await tester.pumpAndSettle();
    expect(find.text('Your status · Confirmed'), findsOneWidget);
    expect(find.text('Check in at this stop'), findsNothing);
    expect(find.textContaining('Finish: unconfirmed'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'removed rider is outstanding until a manager confirms with a named audit note',
      (tester) async {
    var checked = false;
    ApiClient.client = MockClient((req) async {
      if (req.url.path == namesPath) {
        return nameResponse(req, [
          {'user_id': 'm', 'full_name': 'Anu'},
          {'user_id': 'left', 'full_name': 'Kiran'}
        ]);
      }
      if (req.method == 'POST') {
        expect(jsonDecode(req.body), {
          'revision': 4,
          'action': 'CONFIRM',
          'user_id': 'm',
          'note': 'Spoke at the pump'
        });
        checked = true;
      }
      return json(snapshot(
          people: [
            member('m', active: false, current: checked),
            member('left', left: true)
          ],
          revision: checked ? 5 : 4,
          manager: true,
          phase: 'CHECKPOINT',
          name: 'Fuel stop',
          history: [
            if (checked)
              {
                'action': 'CONFIRM',
                'user_id': 'm',
                'actor_id': 'me',
                'note': 'Spoke at the pump',
                'created_at': '2026-11-19T15:45:00Z',
                'checkpoint_name': 'Fuel stop'
              }
          ]));
    });
    await tester.pumpWidget(
        MaterialApp(home: RideRollCallScreen(ride: ride, userId: 'me')));
    await tester.pumpAndSettle();
    expect(find.text('1 awaiting confirmation'), findsOneWidget);
    expect(find.text('Kiran · Left intentionally'), findsOneWidget);
    expect(find.textContaining('No longer a ride member'), findsOneWidget);
    expect(find.textContaining('Last seen unknown'), findsWidgets);
    expect(
        tester
            .widget<OutlinedButton>(
                find.widgetWithText(OutlinedButton, 'Open next checkpoint'))
            .onPressed,
        isNull);
    await tester.tap(find.byTooltip('Account for Anu'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Confirm attendance'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save confirmation'));
    await tester.pumpAndSettle();
    expect(checked, false);
    await tester.enterText(find.byType(TextFormField), '  Spoke at the pump ');
    await tester.tap(find.text('Save confirmation'));
    await tester.pumpAndSettle();
    expect(find.text('0 awaiting confirmation'), findsOneWidget);
    expect(
        tester
            .widget<OutlinedButton>(
                find.widgetWithText(OutlinedButton, 'Open next checkpoint'))
            .onPressed,
        isNotNull);
    await tester.ensureVisible(find.text('Confirmation history'));
    await tester.tap(find.text('Confirmation history'));
    await tester.pumpAndSettle();
    expect(
        find.textContaining('Recorded by You · Fuel stop · Spoke at the pump'),
        findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'a delayed roster cannot restore names after demotion and regrant',
      (tester) async {
    final delayed = Completer<http.Response>();
    int lookups = 0;
    var manager = true;
    ApiClient.client = MockClient((req) async {
      if (req.url.path == namesPath) {
        lookups++;
        if (lookups == 1) return delayed.future;
        return nameResponse(req, [
          {'user_id': 'm', 'full_name': 'Current name'}
        ]);
      }
      expect(req.url.path, '/api/v1/rides/ride/roll-call');
      return json(snapshot(people: [member('m')], manager: manager));
    });
    await tester.pumpWidget(
        MaterialApp(home: RideRollCallScreen(ride: ride, userId: 'me')));
    await tester.pumpAndSettle();
    expect(lookups, 1);
    manager = false;
    await tester.tap(find.byTooltip('Refresh roll call'));
    await tester.pumpAndSettle();
    expect(lookups, 1);
    manager = true;
    await tester.tap(find.byTooltip('Refresh roll call'));
    await tester.pumpAndSettle();
    expect(lookups, 2);
    expect(find.byTooltip('Account for Current name'), findsOneWidget);
    final original = [
      {'user_id': 'm', 'full_name': 'Old name'}
    ];
    delayed.complete(json(mode == 'graphql'
        ? {
            'data': {'participants': original}
          }
        : original));
    await tester.pumpAndSettle();
    expect(find.byTooltip('Account for Current name'), findsOneWidget);
    expect(find.textContaining('Old name'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('a failed name lookup leaves the attendance confirmation usable',
      (tester) async {
    int lookups = 0, writes = 0;
    ApiClient.client = MockClient((req) async {
      if (req.url.path == namesPath) {
        lookups++;
        if (mode == 'graphql') {
          return json({
            'errors': [
              {'message': 'Roster unavailable'}
            ],
            'data': {
              'participants': [
                {'user_id': 'm', 'full_name': 'Partial name'}
              ]
            }
          });
        }
        return http.Response('', 503);
      }
      if (req.method == 'POST') {
        expect(req.url.path, '/api/v1/rides/ride/roll-call/actions');
        expect(jsonDecode(req.body), {'revision': 1, 'action': 'CONFIRM'});
        writes++;
      }
      return json(snapshot(
          people: [member('me', current: writes > 0), member('m')],
          manager: true,
          phase: 'CHECKPOINT'));
    });
    await tester.pumpWidget(
        MaterialApp(home: RideRollCallScreen(ride: ride, userId: 'me')));
    await tester.pumpAndSettle();
    expect(lookups, 1);
    expect(find.textContaining('Partial name'), findsNothing);
    await tester.tap(find.text('Check in at this stop'));
    await tester.pumpAndSettle();
    expect(writes, 1);
    expect(find.text('Your status · Confirmed'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('ten-rider roll-call fixture measures one minute of name lookups',
      (tester) async {
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    final ids = List.generate(10, (i) => 'test-rider-$i');
    final delayed = Completer<void>();
    int lookups = 0, rosterBytes = 0, polls = 0;
    ApiClient.client = MockClient((req) async {
      if (req.url.path == namesPath) {
        lookups++;
        final rows = [
          for (final id in ids)
            {
              'user_id': id,
              'full_name': 'Synthetic $id',
              if (mode != 'rest' && mode != 'graphql') ...{
                'id': 'test-participant-$id',
                'ride_id': 'ride',
                'role': id == ids.first ? 'LEADER' : 'RIDER',
                'status': 'ACCEPTED',
                'avatar_url': '/avatars/$id.webp',
                'joined_at': '2026-01-01T10:00:00Z',
                'last_seen_at': null,
              }
            }
        ];
        final response = nameResponse(req, rows);
        rosterBytes += gzip.encode(response.bodyBytes).length;
        await delayed.future;
        return response;
      }
      expect(req.url.path, '/api/v1/rides/ride/roll-call');
      polls++;
      return json(snapshot(
          people: ids.map((id) => member(id)).toList(), manager: true));
    });
    await tester.pumpWidget(
        MaterialApp(home: RideRollCallScreen(ride: ride, userId: ids.first)));
    await tester.pumpAndSettle();
    final confirm = find.ancestor(
        of: find.text('Check in for departure'),
        matching: find.byWidgetPredicate((w) => w is FilledButton));
    expect(tester.widget<FilledButton>(confirm).onPressed, isNotNull);
    delayed.complete();
    await tester.pumpAndSettle();
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(seconds: 15));
      await tester.pumpAndSettle();
    }
    expect(lookups, 1);
    expect(polls, 5);
    debugPrint('Synthetic 10-rider roll call, 60 simulated seconds, '
        'mode=${mode.isEmpty ? 'baseline' : mode}, lookups=$lookups, '
        'gzip name-response bytes=$rosterBytes');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'stale and offline check-ins reload without replaying the previous checkpoint',
      (tester) async {
    var phase = 'CHECKPOINT';
    var offline = false;
    var posts = 0;
    ApiClient.client = MockClient((req) async {
      if (req.method == 'POST') {
        posts++;
        expect(jsonDecode(req.body), {'revision': 7, 'action': 'CONFIRM'});
        phase = 'FINISH';
        offline = true;
        return http.Response('{"message":"Checkpoint changed"}', 409);
      }
      if (offline) throw http.ClientException('no signal', req.url);
      return json(snapshot(
          people: [member('me')],
          phase: phase,
          revision: phase == 'FINISH' ? 8 : 7,
          name: phase == 'CHECKPOINT' ? 'Fuel stop' : null));
    });
    await tester.pumpWidget(
        MaterialApp(home: RideRollCallScreen(ride: ride, userId: 'me')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Check in at this stop'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Review the current roll call'), findsOneWidget);
    expect(find.text('Showing the last synced roll call'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Check in at this stop'), 180);
    final checkIn = find.ancestor(
        of: find.text('Check in at this stop'),
        matching: find.byWidgetPredicate((widget) => widget is FilledButton));
    expect(tester.widget<FilledButton>(checkIn).onPressed, isNull);
    offline = false;
    await tester.tap(find.byTooltip('Refresh roll call'));
    await tester.pumpAndSettle();
    expect(find.text('Confirm my finish'), findsOneWidget);
    expect(posts, 1);
    await tester.pumpWidget(const SizedBox());
  });
}
