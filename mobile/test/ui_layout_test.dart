import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/screens/rides_screen.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';
import 'package:roadsync_mobile/widgets/ride_card.dart';
import 'package:roadsync_mobile/widgets/stat_card.dart';

void main() {
  Future<void> host(WidgetTester tester, Widget child,
      {double scale = 1}) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
      theme: AppTheme.lightTheme,
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context)
            .copyWith(textScaler: TextScaler.linear(scale)),
        child: child!,
      ),
      home: Scaffold(body: child),
    )));
    await tester.pumpAndSettle();
  }

  testWidgets('ride card handles long routes and large text on a narrow phone',
      (tester) async {
    var opened = false;
    await host(
        tester,
        SingleChildScrollView(
            child: Padding(
          padding: const EdgeInsets.all(20),
          child: RideCard(
            ride: RideModel(
                id: 'ride',
                creatorId: 'owner',
                title: 'A scenic ride along the coast with friends',
                status: 'ACTIVE',
                riderCount: 12345,
                distanceMeters: 123456789,
                waypoints: [
                  WaypointModel(
                      order: 0,
                      name: 'A very long departure location in the city centre',
                      latitude: 8,
                      longitude: 77),
                  WaypointModel(
                      order: 1,
                      name:
                          'A very long destination beside the mountain viewpoint',
                      latitude: 9,
                      longitude: 78),
                ]),
            onTap: () => opened = true,
          ),
        )),
        scale: 2);
    expect(tester.takeException(), isNull);
    expect(find.text('Live ride'), findsOneWidget);
    await tester.tap(find.text('Live ride'));
    expect(opened, isTrue);
  });

  testWidgets('stat card has readable value and caption contrast',
      (tester) async {
    await host(tester, const StatCard(title: 'Rides together', value: '24'));
    final value = tester.widget<Text>(find.text('24'));
    final title = tester.widget<Text>(find.text('Rides together'));
    double contrast(Color foreground) =>
        (Colors.white.computeLuminance() + .05) /
        (foreground.computeLuminance() + .05);
    expect(contrast(value.style!.color!), greaterThanOrEqualTo(4.5));
    expect(contrast(title.style!.color!), greaterThanOrEqualTo(4.5));
  });

  for (final scale in [1.0, 2.0]) {
    testWidgets(
        'home actions and invitation dialog fit narrow phone at $scale text scale',
        (tester) async {
      FlutterSecureStorage.setMockInitialValues({'access_token': 'access'});
      ApiClient.setBaseUrl('http://localhost/api/v1');
      ApiClient.client = MockClient((request) async {
        final Object body;
        if (request.url.path.endsWith('/users/me')) {
          body = {
            'id': 'me',
            'full_name': 'Avery Rider',
            'email': 'rider@example.com'
          };
        } else if (request.url.path.endsWith('/stats/me')) {
          body = {'total': 12, 'upcoming': 2, 'total_distance_km': 540};
        } else {
          body = [];
        }
        return http.Response(jsonEncode(body), 200);
      });
      addTearDown(() => ApiClient.client.close());
      await host(tester, const RidesScreen(), scale: scale);
      expect(tester.takeException(), isNull);
      expect(find.text('Take the scenic way.'), findsNothing);
      await tester.scrollUntilVisible(find.text('Join by code'), 120,
          scrollable: find.byType(Scrollable).first);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Join by code'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Join by code'));
      await tester.pumpAndSettle();
      expect(find.text('Ride code'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
