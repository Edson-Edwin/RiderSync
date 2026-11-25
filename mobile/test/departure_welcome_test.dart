import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/screens/club_tools/ride_welcome.dart';
import 'package:roadsync_mobile/screens/ride_details_tabs/details_tab.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() => ApiClient.client.close());
  http.Response json(Object data) => http.Response(jsonEncode(data), 200);
  Future<void> host(WidgetTester t, Widget page) async {
    await t.pumpWidget(MaterialApp(home: page));
    await t.pumpAndSettle();
  }

  Future<void> tap(WidgetTester t, String label) async {
    await t.ensureVisible(find.text(label).last);
    await t.tap(find.text(label).last);
    await t.pumpAndSettle();
  }

  testWidgets(
      'leader reassigns a follow-up, then loses write controls after ride closes',
      (t) async {
    bool closed = false;
    String assignee = 'co';
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/participants'))
        return json([
          {'user_id': 'co', 'full_name': 'Jo'},
          {'user_id': 'sweep', 'full_name': 'Rae'}
        ]);
      if (req.method == 'PUT') {
        expect(req.url.path,
            '/api/v1/rides/trip/departure-board/follow-ups/task/assignee');
        assignee = jsonDecode(req.body)['assignee_id'];
      }
      return json({
        'checked_in': 0,
        'joining_later': 1,
        'awaiting_confirmation': 0,
        'writable': !closed,
        'can_assign': !closed,
        'members': [
          {'user_id': 'co', 'role': 'CO_LEADER', 'rsvp': 'LATE'},
          {
            'user_id': 'sweep',
            'role': 'SWEEP',
            'rsvp': 'GOING',
            'left_early': true
          }
        ],
        'follow_ups': [
          {
            'id': 'task',
            'rider_id': 'co',
            'assignee_id': assignee,
            'note': 'Check arrival',
            'resolved': false
          }
        ]
      });
    });
    await host(t, const DepartureBoardScreen(rideId: 'trip', userId: 'owner'));
    expect(find.textContaining('Left early'), findsOneWidget);
    await tap(t, 'Reassign');
    await t.tap(find.byType(DropdownButtonFormField<String>));
    await t.pumpAndSettle();
    await tap(t, 'Rae · sweep');
    await tap(t, 'Save');
    expect(assignee, 'sweep');
    expect(find.textContaining('Assigned to Rae'), findsOneWidget);
    closed = true;
    await t.tap(find.byTooltip('Refresh'));
    await t.pumpAndSettle();
    expect(find.text('Assign follow-up'), findsNothing);
    expect(find.text('Mark resolved'), findsNothing);
    expect(find.text('Reassign'), findsNothing);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
      'club participant can volunteer, see whom to meet, release and cancel own request',
      (t) async {
    String? rider = 'new', buddy;
    final writes = <String>[];
    ApiClient.client = MockClient((req) async {
      if (req.url.path.endsWith('/welcome'))
        return json({
          'card': {
            'landmark': 'North gate',
            'signals': 'Hand signals',
            'pace': 'Easy',
            'overtaking': 'Ask',
            'separation': 'Wait'
          },
          'rides': [
            {'id': 'trip', 'title': 'Sunday ride'}
          ],
          'can_edit': false
        });
      if (req.method != 'GET') {
        writes.add('${req.method} ${req.url.path.split('/requests/').last}');
        if (req.url.path.endsWith('/accept')) {
          buddy = 'me';
        } else if (req.method == 'PUT') {
          rider = 'me';
        } else if (buddy != null) {
          buddy = null;
        } else {
          rider = null;
        }
      }
      final free = rider != 'me' && buddy != 'me';
      return json({
        'can_request': free,
        'can_accept': free,
        'requests': [
          if (rider != null)
            {
              'rider_id': rider,
              'rider_name': rider == 'new' ? 'Alex' : 'Sam',
              'buddy_id': buddy,
              'buddy_name': buddy == null ? null : 'Sam'
            },
        ]
      });
    });
    await host(t, const ClubWelcomeScreen(clubId: 'club', userId: 'me'));
    await tap(t, 'Sunday ride');
    await tap(t, 'Be their buddy');
    expect(find.text('Meet Alex'), findsOneWidget);
    expect(find.text('North gate'), findsOneWidget);
    await tap(t, 'Release buddy assignment');
    await tap(t, 'Request a first-ride buddy');
    expect(find.text('Your buddy request is open.'), findsOneWidget);
    await tap(t, 'Cancel my request');
    expect(writes, ['PUT new/accept', 'DELETE me', 'PUT me', 'DELETE me']);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
      'ordinary ride member can open personal buddy details without leadership',
      (t) async {
    ApiClient.client = MockClient((req) async {
      expect(req.url.path, '/api/v1/rides/trip/my-buddies');
      return json([
        {
          'partner_name': 'Alex',
          'club_name': 'Ride club',
          'landmark': 'North gate'
        }
      ]);
    });
    await host(
        t,
        Scaffold(
            body: DetailsTab(
                ride: RideModel(
                    id: 'trip', title: 'Sunday ride', creatorId: 'owner'),
                memberId: 'me')));
    expect(find.text('Departure board and handover'), findsNothing);
    await tap(t, 'Your departure buddy');
    expect(find.text('Meet Alex'), findsOneWidget);
    expect(find.text('North gate · Ride club'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
  });
}
