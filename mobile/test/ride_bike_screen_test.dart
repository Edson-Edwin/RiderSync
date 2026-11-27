import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/screens/ride_bike_screen.dart';

void main() {
  testWidgets(
      'retries the current garage and keeps the ride motorcycle private until opt-in',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'rider-token'});
    final previous = ApiClient.client;
    addTearDown(() {
      ApiClient.client.close();
      ApiClient.client = previous;
    });

    const rideId = 'breakfast-ride';
    const bikeId = 'garage-motorcycle';
    const plate = 'KL-07-PRIVATE-1234';
    const name = 'Royal Enfield Himalayan';
    var garageReads = 0, choiceReads = 0, rosterReads = 0;
    final writes = <Map<String, dynamic>>[];
    http.Response json(Object body) => http.Response(jsonEncode(body), 200);
    ApiClient.client = MockClient((request) async {
      expect(request.headers['authorization'], 'Bearer rider-token');
      switch ((request.method, request.url.path)) {
        case ('GET', '/api/v1/rides/$rideId/bike-choice'):
          if (++choiceReads == 1) return http.Response('', 503);
          return json({
            'kind': writes.isEmpty ? 'NOT_DECIDED' : 'GARAGE',
            'revision': '${writes.length}',
            if (writes.isNotEmpty) 'garage_bike_id': bikeId,
            'share_with_ride':
                writes.isNotEmpty && writes.last['share_with_ride'] == true,
          });
        case ('GET', '/api/v1/rides/$rideId/shared-bikes'):
          expect(request.url.queryParameters, {'page': '0'});
          if (++rosterReads == 1) return http.Response('', 503);
          return json({
            'items': [
              if (writes.isNotEmpty && writes.last['share_with_ride'] == true)
                {
                  'user_id': 'rider',
                  'make': 'Royal Enfield',
                  'model': 'Himalayan',
                },
            ],
            'has_more': false,
          });
        case ('GET', '/api/v1/users/me/motorcycles'):
          if (++garageReads == 1) return http.Response('', 503);
          return json([
            {
              'id': bikeId,
              'make': 'Royal Enfield',
              'model': 'Himalayan',
              'license_plate': plate,
            },
          ]);
        case ('PUT', '/api/v1/rides/$rideId/bike-choice'):
          writes.add(jsonDecode(request.body) as Map<String, dynamic>);
          return http.Response('', 204);
        default:
          throw StateError('Unexpected ${request.method} ${request.url.path}');
      }
    });

    Future<void> tap(Finder target) async {
      await tester.ensureVisible(target);
      await tester.tap(target);
      await tester.pumpAndSettle();
    }

    await tester.pumpWidget(const MaterialApp(
        home: RideBikeScreen(rideId: rideId, names: {'rider': 'Test rider'})));
    await tester.pumpAndSettle();
    await tap(find.textContaining('Retry choice'));
    expect(choiceReads, 2);
    await tap(find.text('Retry shared motorcycles'));
    expect(rosterReads, 2);
    await tap(find.text('Decide later'));
    await tap(find.text('From my garage').last);
    expect(garageReads, 1);
    expect(writes, isEmpty);

    final retry = find.text('Garage unavailable. Retry');
    await tap(retry);
    expect(tester.takeException(), isNull);
    expect(garageReads, 2);
    expect(retry, findsNothing);
    final save = find.text('Save ride motorcycle');
    await tap(save);
    expect(find.text('Choose a motorcycle from your garage.'), findsOneWidget);
    expect(writes, isEmpty);
    await tap(find.widgetWithText(DropdownButton<String>, 'Select motorcycle'));
    expect(find.textContaining(plate), findsNothing);
    await tap(find.text(name).last);

    final share = find.byType(SwitchListTile);
    expect(tester.widget<SwitchListTile>(share).value, isFalse);
    await tap(save);
    expect(writes, [
      {
        'expected_revision': '0',
        'kind': 'GARAGE',
        'garage_bike_id': bikeId,
        'share_with_ride': false,
      }
    ]);
    expect(find.text('No motorcycles shared on this page.'), findsOneWidget);
    expect(tester.widget<SwitchListTile>(share).value, isFalse);

    await tap(share);
    expect(tester.widget<SwitchListTile>(share).value, isTrue);
    await tap(save);
    expect(writes, hasLength(2));
    expect(writes.last, {
      'expected_revision': '1',
      'kind': 'GARAGE',
      'garage_bike_id': bikeId,
      'share_with_ride': true,
    });
    final rosterEntry = find.widgetWithText(ListTile, 'Test rider');
    expect(find.descendant(of: rosterEntry, matching: find.text(name)),
        findsOneWidget);
    expect(find.textContaining(plate), findsNothing);

    await SecureStorage.saveTokens(accessToken: 'other-rider-token');
    await tester.pumpAndSettle();
    expect(
        find.text('Sign in again to view ride motorcycles.'), findsOneWidget);
    expect(rosterEntry, findsNothing);
    expect(save, findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
}
