import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/screens/ride_details_tabs/route_tab.dart';

void main() {
  final ride =
      RideModel(id: 'r', title: 'Trip', creatorId: 'owner', waypoints: [
    for (final i in [0, 1, 2])
      WaypointModel(
          id: 'w$i',
          name: 'Stop $i',
          order: i,
          latitude: 10.0 + i,
          longitude: 75.0 + i)
  ]);
  for (final changed in [false, true]) {
    testWidgets(
        changed
            ? 'stop change after briefing blocks an external handoff'
            : 'provider outage preserves stops; failed external handoff exposes coordinates',
        (tester) async {
      FlutterSecureStorage.setMockInitialValues({'access_token': 'token'});
      ApiClient.setBaseUrl('http://localhost/api/v1');
      int fetches = 0;
      final old = ApiClient.client;
      final launched = <Uri>[];
      ApiClient.client = MockClient((req) async {
        if (req.url.path.endsWith('/calculate-route'))
          return http.Response('{"message":"Provider offline"}', 503);
        if (req.url.path.endsWith('/updates'))
          return http.Response(
              '{"updates":[],"can_manage":false,"recipients":[],"has_more":false}',
              200);
        fetches++;
        final current = ride.toJson();
        if (changed && fetches > 1)
          (current['waypoints'] as List).last['latitude'] = 15.0;
        return http.Response(jsonEncode(current), 200);
      });
      try {
        await tester.pumpWidget(MaterialApp(
            home: Scaffold(
                body: RouteTab(
                    ride: ride,
                    openMaps: (uri) async {
                      launched.add(uri);
                      return false;
                    }))));
        await tester.pumpAndSettle();
        expect(find.text('Road preview unavailable'), findsOneWidget);
        final leg = find.text('Open leg 1: Stop 0 → Stop 1');
        await tester.ensureVisible(leg);
        await tester.tap(leg);
        await tester.pumpAndSettle();
        expect(find.text('Review the current ride plan'), findsOneWidget);
        expect(
            find.textContaining('opening Maps pauses updates'), findsOneWidget);
        expect(launched, isEmpty);
        final ios = defaultTargetPlatform == TargetPlatform.iOS;
        final label = ios ? 'Apple Maps' : 'Google Maps';
        await tester.tap(find.text('Open $label'));
        await tester.pumpAndSettle();
        if (changed) {
          expect(launched, isEmpty);
        } else {
          expect(launched.single.queryParameters[ios ? 'daddr' : 'destination'],
              '11.0,76.0');
          expect(find.textContaining('Could not open $label'), findsOneWidget);
          expect(find.text('10.0,75.0'), findsOneWidget);
        }
        await tester.pumpWidget(const SizedBox());
      } finally {
        ApiClient.client.close();
        ApiClient.client = old;
      }
    },
        variant: const TargetPlatformVariant(
            {TargetPlatform.android, TargetPlatform.iOS}));
  }
}
