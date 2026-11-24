import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/family_sharing_service.dart';
import 'package:roadsync_mobile/screens/family_sharing_screen.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final now = DateTime.utc(2026, 11, 21, 9);
  Map<String, dynamic> raw(DateTime n) => {
        'id': 's',
        'ride_id': 'r',
        'expires_at': n.add(const Duration(minutes: 15)).toIso8601String(),
        'viewers': [
          {'id': 'v', 'email': 'Family+ride@example.in'}
        ]
      };
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  test('audience, point age and exact grant expiry are checked locally', () {
    expect(familyEmails(' ONE+club@Example.in, two+club@Example.in '),
        ['ONE+club@Example.in', 'two+club@Example.in']);
    for (final input in [
      '',
      'a@b.in,A@b.in',
      'bad',
      'a@b.in,',
      'a@b.in;b@b.in;c@b.in;d@b.in;e@b.in;f@b.in'
    ]) {
      expect(() => familyEmails(input), throwsFormatException);
    }
    final view = FamilyView.fromJson({
      'id': 's',
      'rider_name': 'Riya',
      'expires_at': now.add(const Duration(seconds: 5)).toIso8601String(),
      'point': {
        'latitude': 10,
        'longitude': 72,
        'measured_at': now.toIso8601String(),
        'valid_until': now.add(const Duration(seconds: 3)).toIso8601String()
      }
    });
    expect(view.visible(now), isNotNull);
    expect(view.visible(now.add(const Duration(seconds: 3))), isNull);
    expect(view.visible(now.subtract(const Duration(seconds: 1))), isNull);
    expect(FamilyFix(91, 18, now).fresh(now), isFalse);
  });

  test(
      'foreground publisher drops old fixes, revokes viewers and stops after disconnected removal',
      () async {
    final calls = <http.Request>[];
    var failStop = true;
    ApiClient.client = MockClient((r) async {
      calls.add(r);
      if (r.method == 'POST') return http.Response(jsonEncode(raw(now)), 201);
      if (r.method == 'DELETE' && failStop)
        throw http.ClientException('offline');
      return http.Response('', 204);
    });
    var measured = now;
    final publisher = FamilyPublisher('r',
        clearGroup: () async {},
        locate: () async => FamilyFix(12.9, 77.6, measured),
        now: () => now);
    await publisher.start('Family+ride@example.in', 15);
    expect(publisher.running, isTrue);
    await publisher.tick();
    measured = now.subtract(const Duration(seconds: 40));
    await publisher.tick();
    expect(calls.where((r) => r.method == 'PUT'), hasLength(1));
    expect(calls.map((r) => r.url.path),
        everyElement(contains('/family-sharing')));
    final create = jsonDecode(calls.first.body);
    expect(create['viewer_emails'], ['Family+ride@example.in']);
    expect(create['request_id'], matches(RegExp(r'^[a-f0-9-]{36}$')));
    expect(jsonDecode(calls[1].body)['measured_at'], now.toIso8601String());
    await publisher.stop();
    expect(publisher.running, isFalse);
    expect(publisher.unconfirmed, isTrue);
    await publisher.tick();
    expect(calls.where((r) => r.method == 'PUT'), hasLength(1));
    failStop = false;
    await publisher.revoke('v');
    expect(calls.any((r) => r.url.path.endsWith('/viewers/v')), isTrue);
    expect(publisher.session, isNull);
  });

  test(
      'navigating away during create removes late grant without sending coordinates',
      () async {
    final creating = Completer<void>(), response = Completer<http.Response>();
    final methods = <String>[];
    ApiClient.client = MockClient((r) async {
      methods.add(r.method);
      if (r.method == 'POST') {
        creating.complete();
        return response.future;
      }
      return http.Response('', 204);
    });
    final publisher = FamilyPublisher('r',
        clearGroup: () async {},
        locate: () async => FamilyFix(12, 77, now),
        now: () => now);
    final start = publisher.start('Family+ride@example.in', 15);
    await creating.future;
    await publisher.stop();
    response.complete(http.Response(jsonEncode(raw(now)), 201));
    await start;
    expect(methods, ['POST', 'DELETE']);
    expect(publisher.running, isFalse);
  });

  testWidgets(
      'family viewer clears exact location before showing a failed or backgrounded screen',
      (tester) async {
    Completer<http.Response>? resumedResponse;
    var pointReads = 0;
    ApiClient.client = MockClient((r) async {
      final now = DateTime.now().toUtc();
      final grant = {
        'id': 's',
        'rider_name': 'Riya',
        'expires_at': now.add(const Duration(minutes: 5)).toIso8601String()
      };
      if (r.url.path.endsWith('/family-shares'))
        return http.Response(jsonEncode([grant]), 200);
      pointReads++;
      final pending = resumedResponse;
      if (pending != null) return pending.future;
      return http.Response(
          jsonEncode({
            ...grant,
            'point': {
              'latitude': 12.9,
              'longitude': 77.6,
              'measured_at': now.toIso8601String(),
              'valid_until':
                  now.add(const Duration(seconds: 20)).toIso8601String()
            }
          }),
          200);
    });
    await tester.pumpWidget(const MaterialApp(home: FamilyInboxScreen()));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Riya'));
    await tester.pumpAndSettle();
    expect(find.textContaining('12.900000'), findsOneWidget);
    final foregroundPointReads = pointReads;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pump();
    expect(find.textContaining('12.900000'), findsNothing);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump(const Duration(seconds: 4));
    expect(find.textContaining('12.900000'), findsNothing);
    expect(pointReads, foregroundPointReads);
    final denial = Completer<http.Response>();
    resumedResponse = denial;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    expect(pointReads, foregroundPointReads + 1);
    expect(find.textContaining('12.900000'), findsNothing);
    denial.complete(http.Response('', 403));
    await tester.pumpAndSettle();
    expect(find.textContaining('12.900000'), findsNothing);
    expect(find.byType(LinearProgressIndicator), findsNothing);
    expect(find.textContaining('You do not have permission to do that.'),
        findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
}
