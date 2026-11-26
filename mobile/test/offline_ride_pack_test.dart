import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/main.dart';
import 'package:roadsync_mobile/models/offline_ride_pack.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/screens/offline_ride_packs_screen.dart';

String token(String subject) =>
    'header.${base64UrlEncode(utf8.encode(jsonEncode({
          'sub': subject
        })))}.signature';
Map<String, dynamic> ride(String destination,
        {String revision = '2026-11-19T12:00:00Z'}) =>
    {
      'id': 'ride',
      'title': 'Hill ride',
      'creator_id': 'owner',
      'privacy': 'PRIVATE',
      'join_code': 'PRIVATE_CODE',
      'participant_count': 12,
      'updated_at': revision,
      'description': 'Meet by the post office',
      'briefing': {'required_gear': 'Rain jacket'},
      'waypoints': [
        {
          'id': 'end',
          'sequence_order': 2,
          'location_name': destination,
          'latitude': 10.2,
          'longitude': 76.2,
          'stop_plan': {'kind': 'MEAL', 'facilities': 'Café'}
        },
        {
          'id': 'start',
          'sequence_order': 1,
          'location_name': 'Kochi',
          'latitude': 9.8,
          'longitude': 76.1
        }
      ],
    };
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': token('rider')});
    ApiClient.setBaseUrl('http://127.0.0.1/api/v1');
  });
  tearDown(() => ApiClient.client.close());

  test(
      'encodes a minimum-data ordered plan, validates coordinates, and measures UTF-8 bytes',
      () {
    final original = ride('Munnar');
    final pack = OfflineRidePack.prepare(
        RideModel.fromJson(original), [], DateTime.utc(2026));
    expect(pack.stops.map((s) => s.name), ['Kochi', 'Munnar']);
    expect(pack.encoded, isNot(contains('PRIVATE_CODE')));
    expect(pack.encoded, isNot(contains('creator_id')));
    expect(pack.encoded, isNot(contains('participant_count')));
    expect(pack.bytes, utf8.encode(pack.encoded).length);
    expect(OfflineRidePack.decode(pack.encoded).encoded, pack.encoded);
    original['waypoints'][0]['latitude'] = 91;
    expect(
        () => OfflineRidePack.prepare(
            RideModel.fromJson(original), [], DateTime.now()),
        throwsFormatException);
  });

  test(
      'encrypted local records isolate backend and account; logout clears packs and invalidates outstanding writers',
      () async {
    final s = await OfflinePackStorage.open(ApiClient.baseUrl);
    await s.write('ride', 'local');
    await s.write('next-ride', 'second local pack');
    const vault = FlutterSecureStorage();
    await vault.write(key: 'unrelated_setting', value: 'keep');
    expect(await (await OfflinePackStorage.open('another-backend')).list(),
        isEmpty);
    await SecureStorage.saveTokens(accessToken: token('friend'));
    expect(await (await OfflinePackStorage.open(ApiClient.baseUrl)).list(),
        isEmpty);
    await expectLater(s.write('ride', 'stale'), throwsFormatException);
    final generation = SecureStorage.sessionGeneration;
    for (final key in [
      'sos_request_fixture',
      'ride_planner_v1_fixture',
      'ride-publication:fixture',
      'event_door_fixture',
      'rental_retry_fixture'
    ]) {
      await SecureStorage.writePrivateDraft(key, 'private', generation);
    }
    await SecureStorage.clearTokens();
    await expectLater(
        SecureStorage.writePrivateDraft(
            'sos_request_fixture', 'stale', generation),
        throwsFormatException);
    expect(await vault.readAll(), {'unrelated_setting': 'keep'});
    expect(
        (await const FlutterSecureStorage().readAll())
            .keys
            .where((k) => k.startsWith('ridersync_pack')),
        isEmpty);
  });

  testWidgets('the open pack list removes a saved title when membership ends',
      (t) async {
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    var member = true;
    var checks = 0;
    ApiClient.client = MockClient((request) async {
      expect(request.url.path, '/api/v1/rides/ride/membership');
      checks++;
      return http.Response(jsonEncode({'member': member}), 200);
    });
    final store = await OfflinePackStorage.open(ApiClient.baseUrl);
    final pack = OfflineRidePack.prepare(
        RideModel.fromJson(ride('Munnar')), [], DateTime.now());
    await store.write(pack.rideId, pack.encoded);
    await t.pumpWidget(const MaterialApp(home: OfflineRidePacksScreen()));
    await t.pumpAndSettle();
    expect(find.text('Hill ride'), findsOneWidget);
    member = false;
    await t.pump(const Duration(seconds: 30));
    await t.pumpAndSettle();
    expect(checks, greaterThanOrEqualTo(2));
    expect(find.text('Hill ride'), findsNothing);
    expect(await store.read('ride'), isNull);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
      'save selected contacts, reopen with no network, review changed route and delete',
      (t) async {
    var offline = false, destination = 'Munnar';
    ApiClient.client = MockClient((r) async {
      if (offline) throw http.ClientException('offline');
      final body = switch (r.url.path) {
        '/api/v1/rides/ride/membership' => {
            'member': true,
            'status': 'ACCEPTED'
          },
        '/api/v1/rides/ride' => ride(destination),
        '/api/v1/users/me/emergency-contacts' => [
            {'id': 'c1', 'name': 'Anu', 'phone_number': '+919123456780'},
            {'id': 'c2', 'name': 'Dev', 'phone_number': '+919123456781'},
          ],
        _ => throw StateError(r.url.path),
      };
      return http.Response.bytes(utf8.encode(jsonEncode(body)), 200);
    });
    await t.binding.setSurfaceSize(const Size(480, 1500));
    addTearDown(() => t.binding.setSurfaceSize(null));
    await t.pumpWidget(
        const MaterialApp(home: OfflineRidePackScreen(rideId: 'ride')));
    await t.pumpAndSettle();
    await t.tap(find.text('Anu'));
    await t.pumpAndSettle();
    await t.tap(find.text('Save on this device'));
    await t.pumpAndSettle();
    final store = await OfflinePackStorage.open(ApiClient.baseUrl);
    final saved = (await store.read('ride'))!;
    expect(saved, contains('+919123456780'));
    expect(saved, isNot(contains('9123456781')));
    await t.pumpWidget(const SizedBox());
    await t.pumpAndSettle();
    offline = true;
    await t.pumpWidget(const MaterialApp(home: OfflineRidePacksScreen()));
    await t.pumpAndSettle();
    await t.tap(find.text('Hill ride'));
    await t.pumpAndSettle();
    expect(find.text('Saved on this device'), findsOneWidget);
    expect(find.textContaining('2. Munnar'), findsOneWidget);
    expect(find.textContaining('Anu · +919123456780'), findsOneWidget);
    expect(find.textContaining('Showing your saved copy'), findsOneWidget);
    offline = false;
    destination = 'Fort Kochi';
    await t.tap(find.text('Check for changes'));
    await t.pumpAndSettle();
    expect(find.text('Review updated pack'), findsOneWidget);
    expect(await store.read('ride'), saved);
    await t.tap(find.text('Review updated pack'));
    await t.pumpAndSettle();
    expect(find.textContaining('2. Fort Kochi'), findsOneWidget);
    final packScroll = find
        .descendant(
            of: find.byType(OfflineRidePackScreen),
            matching: find.byType(Scrollable))
        .first;
    await t.scrollUntilVisible(find.text('Replace saved pack'), 240,
        scrollable: packScroll);
    await t.tap(find.text('Replace saved pack'));
    await t.pumpAndSettle();
    expect((await store.read('ride'))!, contains('Fort Kochi'));
    await t.scrollUntilVisible(find.text('Delete offline pack'), 240,
        scrollable: packScroll);
    await t.tap(find.text('Delete offline pack'));
    await t.pumpAndSettle();
    await t.tap(find.text('Delete'));
    await t.pumpAndSettle();
    expect(await store.list(), isEmpty);
    // The vault operation may finish after the dialog animation. Render the
    // resulting pop and the list's refreshed storage snapshot before asserting.
    await t.pumpAndSettle();
    expect(find.byType(OfflineRidePackScreen), findsNothing);
    expect(find.textContaining('No packs saved'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('a cold start with no network can open the saved plan from Rides',
      (t) async {
    final pack = OfflineRidePack.prepare(
        RideModel.fromJson(ride('Munnar')), [], DateTime.now());
    await (await OfflinePackStorage.open(ApiClient.baseUrl))
        .write('ride', pack.encoded);
    ApiClient.client = MockClient((_) async {
      throw http.ClientException('offline');
    });
    await t.binding.setSurfaceSize(const Size(480, 1500));
    addTearDown(() => t.binding.setSurfaceSize(null));

    await t.pumpWidget(const ProviderScope(child: RiderSyncApp()));
    await t.pumpAndSettle();
    await t.tap(find.text('Offline ride packs'));
    await t.pumpAndSettle();
    await t.tap(find.text('Hill ride'));
    await t.pumpAndSettle();

    expect(find.textContaining('1. Kochi'), findsOneWidget);
    expect(find.textContaining('2. Munnar'), findsOneWidget);
    expect(find.textContaining('Showing your saved copy'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('reconnecting after revoked membership removes private data',
      (t) async {
    final store = await OfflinePackStorage.open(ApiClient.baseUrl);
    final pack = OfflineRidePack.prepare(
        RideModel.fromJson(ride('Private hill')), [], DateTime.now());
    await store.write('ride', pack.encoded);
    ApiClient.client =
        MockClient((r) async => http.Response('{"member":false}', 200));
    await t.pumpWidget(
        const MaterialApp(home: OfflineRidePackScreen(rideId: 'ride')));
    await t.pumpAndSettle();
    expect(
        find.textContaining('offline pack has been removed'), findsOneWidget);
    expect(find.textContaining('Private hill'), findsNothing);
    expect(await store.list(), isEmpty);
    await t.pumpWidget(const SizedBox());
  });
}
