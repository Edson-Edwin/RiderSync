import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/ride_updates_screen.dart';

void main() {
  for (final scenario in ['changed again', 'cancelled', 'removed']) {
    testWidgets(
        'pre-navigation review checks the current server plan when the rider is $scenario',
        (tester) async {
      FlutterSecureStorage.setMockInitialValues({});
      var reads = 0, acknowledgments = 0;
      bool? allowed;
      ApiClient.client = MockClient((r) async {
        final now = DateTime.now().toUtc().toIso8601String();
        if (r.url.path.endsWith('/rides/r'))
          return http.Response(
              jsonEncode({
                'id': 'r',
                'title': 'Club ride',
                'creator_id': 'owner',
                'status': scenario == 'cancelled' ? 'CANCELLED' : 'ACTIVE',
                'briefing': {'required_gear': 'Bring water'},
                'waypoints': []
              }),
              200);
        if (r.method == 'POST') {
          acknowledgments++;
        } else {
          reads++;
        }
        if (scenario == 'removed') return http.Response('', 403);
        return http.Response(
            jsonEncode({
              'can_manage': false,
              'recipients': [],
              'updates': [
                {
                  'version': scenario == 'changed again' && acknowledgments != 0
                      ? 2
                      : 1,
                  'kind':
                      scenario == 'cancelled' ? 'CANCELLED' : 'PLAN_CHANGED',
                  'created_at': now,
                  'needs_ack':
                      acknowledgments == 0 || scenario == 'changed again',
                  'acknowledged': acknowledgments != 0,
                  'changes': [
                    {'field': 'DEPARTURE', 'before': '06:00', 'after': '07:00'}
                  ]
                }
              ]
            }),
            200);
      });
      await tester.pumpWidget(MaterialApp(
          home: Builder(
              builder: (context) => Scaffold(
                  body: FilledButton(
                      onPressed: () async {
                        allowed =
                            await reviewBeforeRideNavigation(context, 'r');
                      },
                      child: const Text('Navigate'))))));
      await tester.tap(find.text('Navigate'));
      await tester.pumpAndSettle();
      if (scenario != 'removed') {
        expect(find.textContaining('Bring water'), findsOneWidget);
        expect(find.textContaining('Previous: 06:00'), findsOneWidget);
        expect(acknowledgments, 0);
        await tester.tap(find.text(scenario == 'cancelled'
            ? 'Acknowledge cancellation'
            : 'Acknowledge and continue'));
        await tester.pumpAndSettle();
      }
      expect(allowed, false);
      expect(reads, 1);
      expect(acknowledgments, scenario == 'removed' ? 0 : 1);
    });
  }
}
