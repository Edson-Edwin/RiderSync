import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/create_ride_screen.dart';
import 'package:roadsync_mobile/services/ride_draft_service.dart';

void main() {
  testWidgets(
      'restores a web draft and preserves partial stops and web-only fields when edited on mobile',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'fixture.eyJzdWIiOiJtZSJ9.test'});
    var revision = 8;
    var draft = {
      ...emptyRideDraft(),
      'step': 2,
      'title': 'Sunday ride',
      'vehicle_profile': 'cruiser',
      'departure_date': '2027-03-31',
      'departure_time': '',
      'cover_upload_pending': true,
      'send_invites': true,
      'waypoints': [
        {
          'id': 's',
          'name': 'Partial town',
          'latitude': null,
          'longitude': null,
          'stop_plan': {}
        }
      ]
    };
    var publishes = 0, writes = 0;
    ApiClient.client = MockClient((req) async {
      if (!req.url.path.endsWith('/me/draft')) {
        publishes++;
        return http.Response('', 500);
      }
      if (req.method == 'PUT') {
        writes++;
        draft = Map<String, dynamic>.from(jsonDecode(req.body)['draft']);
        revision++;
      }
      return http.Response(
          jsonEncode(
              {'revision': revision, 'draft': draft, 'updated_at': null}),
          200);
    });
    await tester.pumpWidget(
        const ProviderScope(child: MaterialApp(home: CreateRideScreen())));
    await tester.pumpAndSettle();
    expect(find.text('Sunday ride'), findsOneWidget);
    expect(find.text('Partial town'), findsOneWidget);
    expect(find.text('Send invitations on creation'), findsNothing);
    expect(
        find.text(
            'After creating the ride, open Riders and choose Invite a rider.'),
        findsOneWidget);
    expect(writes, 0);
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Ride name'), 'Sunday hills');
    await tester.pump(const Duration(milliseconds: 650));
    await tester.pumpAndSettle();
    expect(draft['title'], 'Sunday hills');
    expect(draft['step'], 2);
    expect(draft['send_invites'], true);
    expect(draft['vehicle_profile'], 'cruiser');
    expect(draft['departure_time'], '');
    expect(draft['waypoints'][0]['latitude'], isNull);
    expect(draft['cover_upload_pending'], true);
    final remove = find.text('Remove interrupted cover upload');
    await tester.ensureVisible(remove);
    await tester.tap(remove);
    await tester.pump(const Duration(milliseconds: 650));
    await tester.pumpAndSettle();
    expect(draft['cover_upload_pending'], false);
    expect(publishes, 0);
    await tester.pumpWidget(const SizedBox());
  });
}
