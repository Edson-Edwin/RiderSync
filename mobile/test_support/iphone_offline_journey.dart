import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/screens/offline_ride_packs_screen.dart';

// Only the transport is replaced on the simulator. Vault reads and writes
// must cross the platform channel and survive replacing the widget tree.
Future<void> iphoneOfflineJourney(WidgetTester tester) async {
  const origin = 'https://qa.invalid/api/v1';
  final previousClient = ApiClient.client;
  var offline = false;
  final fixtureClient = MockClient((request) async {
    if (offline) throw http.ClientException('Offline test transport');
    final Object body = switch (request.url.path) {
      '/api/v1/rides/qa-ride/membership' => {
          'member': true,
          'status': 'ACCEPTED'
        },
      '/api/v1/rides/qa-ride' => {
          'id': 'qa-ride',
          'title': 'Simulator ride',
          'creator_id': 'fixture-leader',
          'waypoints': [
            {
              'id': 'stop',
              'sequence_order': 1,
              'location_name': 'Meeting entrance',
              'latitude': 1.0,
              'longitude': 2.0
            },
            {
              'id': 'finish',
              'sequence_order': 2,
              'location_name': 'Finish',
              'latitude': 1.1,
              'longitude': 2.1
            }
          ]
        },
      '/api/v1/users/me/emergency-contacts' => [],
      _ => throw StateError('Unexpected smoke request: ${request.url.path}'),
    };
    return http.Response.bytes(utf8.encode(jsonEncode(body)), 200);
  });
  String token(String subject) =>
      'fixture.${base64UrlEncode(utf8.encode(jsonEncode({
            'sub': subject
          })))}.fixture';
  Future<void> waitFor(Finder finder) async {
    for (var attempt = 0;
        attempt < 100 && finder.evaluate().isEmpty;
        attempt++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(finder, findsWidgets);
  }

  Future<void> open(Widget screen) async {
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(MaterialApp(home: screen));
  }

  if (await SecureStorage.getAccessToken() != null) {
    fail('Use a fresh, disposable QA installation for the offline smoke.');
  }
  try {
    ApiClient.setBaseUrl(origin);
    ApiClient.client = fixtureClient;
    await SecureStorage.saveTokens(accessToken: token('qa-owner'));
    await open(const OfflineRidePackScreen(rideId: 'qa-ride'));
    final packScroll = find
        .descendant(
            of: find.byType(OfflineRidePackScreen),
            matching: find.byType(Scrollable))
        .first;
    final save = find.text('Save on this device');
    await waitFor(find.text('Check for changes'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(save.hitTestable(), 160,
        scrollable: packScroll);
    await tester.pumpAndSettle();
    await tester.tap(save);
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
        find.text('Saved on this device').hitTestable(), -280,
        scrollable: packScroll);
    offline = true;
    await open(const OfflineRidePacksScreen());
    final ride = find.text('Simulator ride');
    await waitFor(ride);
    await tester.tap(ride);
    await tester.pumpAndSettle();
    await waitFor(find.text('Saved on this device'));
    for (final label in ['1. Meeting entrance', 'Showing your saved copy']) {
      await tester.scrollUntilVisible(
          find.textContaining(label).hitTestable(), 160,
          scrollable: packScroll);
    }
    await tester.pumpWidget(const SizedBox());
    await SecureStorage.clearTokens();
    await SecureStorage.saveTokens(accessToken: token('qa-second'));
    await open(const OfflineRidePacksScreen());
    await waitFor(find.textContaining('No packs saved'));
    expect(
        await (await OfflinePackStorage.open(origin)).read('qa-ride'), isNull);
  } finally {
    await tester.pumpWidget(const SizedBox());
    await SecureStorage.clearTokens();
    ApiClient.client = previousClient;
    fixtureClient.close();
  }
}
