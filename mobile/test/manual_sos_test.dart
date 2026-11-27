import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/manual_sos_service.dart';
import 'package:roadsync_mobile/screens/manual_sos_screen.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final now = DateTime.utc(2026, 11, 20, 12);
  const receiptPath = '/sos/respond#A_single-use-token_12345';
  final origin = Uri.parse('https://club.example');

  test(
      'ack links use only the configured HTTPS origin and fixed fragment route',
      () {
    expect(sosPublicOrigin('https://club.example/'), isNotNull);
    for (final s in [
      '',
      'http://club.example',
      'https://u:p@club.example',
      'https://club.example/else'
    ]) {
      expect(sosPublicOrigin(s), isNull);
    }
    expect(sosAckLink(origin, receiptPath).toString(),
        'https://club.example$receiptPath');
    for (final s in [
      '//other.example/sos/respond#abc',
      'https://other.example',
      '/sos/respond?token=secret',
      '/sos/respond#'
    ]) {
      expect(sosAckLink(origin, s), isNull);
    }
    expect(sosAckLink(null, receiptPath), isNull);
  });

  test(
      'SMS contains only chosen GPS and recipient link; stale/invalid fixes stay out',
      () {
    final measured = now.subtract(const Duration(seconds: 8));
    final fresh = SosFix(9.3, 76.4, 4.5, measured);
    final link = sosAckLink(origin, receiptPath);
    final text = sosMessage(now: now, fix: fresh, acknowledgment: link);
    expect(text, contains('9.30000, 76.40000'));
    expect(text, contains('±5 m'));
    expect(text, contains(measured.toIso8601String()));
    expect(text, contains('8s before review'));
    expect(sosComposer('+91 9123456780', text).queryParameters['body'], text);
    for (final fix in [
      null,
      SosFix(9, 76, 1, now.subtract(const Duration(minutes: 1))),
      SosFix(99, 76, 2, now),
      SosFix(9, 76, 0, now),
      SosFix(9, 76, 3, now.add(const Duration(seconds: 1)))
    ]) {
      final plain = sosMessage(now: now, fix: fix);
      expect(plain, isNot(contains('GPS')));
      expect(plain, isNot(contains('respond')));
    }
    expect(() => sosComposer('bad', text), throwsFormatException);
  });

  test(
      'iPhone Messages receives the exact reviewed SMS and reports the local outcome',
      () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    const channel = MethodChannel('ridersync/sms');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    addTearDown(() {
      debugDefaultTargetPlatformOverride = null;
      messenger.setMockMethodCallHandler(channel, null);
    });
    const body =
        'Help ±5 m\nhttps://club.example/sos/respond#sample_1234567890';
    String? response;
    messenger.setMockMethodCallHandler(channel, (call) async {
      expect(call.method, 'compose');
      expect(call.arguments, {'recipient': '+919123456780', 'body': body});
      return response;
    });
    for (final outcome in [
      SosComposeResult.sent,
      SosComposeResult.cancelled,
      SosComposeResult.failed,
      SosComposeResult.unavailable
    ]) {
      response = outcome.name;
      final result = await composeSos('+91 9123456780', body);
      expect(result, outcome);
      expect(
          result.attemptStatus,
          outcome == SosComposeResult.unavailable
              ? 'COMPOSER_FAILED'
              : 'COMPOSER_OPENED');
      expect(
          result.offerCopy,
          outcome == SosComposeResult.unavailable ||
              outcome == SosComposeResult.failed);
    }
    expect(SosComposeResult.sent.message, contains('Delivery is unconfirmed'));
    expect(SosComposeResult.cancelled.message, contains('No message was sent'));
    messenger.setMockMethodCallHandler(channel, null);
    expect(
        await composeSos('+919123456780', body), SosComposeResult.unavailable);
  });

  test(
      'pending draft retries end after 24 hours and reject missing or future creation times',
      () {
    final draft = {'created_at': now.toIso8601String()};
    expect(recentSosDraft(draft, now.add(const Duration(hours: 23))), true);
    expect(recentSosDraft(draft, now.add(const Duration(hours: 24))), false);
    expect(
        recentSosDraft(draft, now.subtract(const Duration(seconds: 1))), false);
    expect(recentSosDraft({}, now), false);
  });

  testWidgets(
      'offline SMS is explicitly untracked, shows the chosen recipient and cancels without a send',
      (t) async {
    FlutterSecureStorage.setMockInitialValues({});
    ApiClient.setBaseUrl('https://api.example/api/v1');
    final original = ApiClient.client;
    addTearDown(() {
      ApiClient.client.close();
      ApiClient.client = original;
    });
    final requests = <String>[];
    ApiClient.client = MockClient((req) async {
      requests.add(req.method);
      throw http.ClientException('offline');
    });
    t.view.physicalSize = const Size(320, 640);
    t.view.devicePixelRatio = 1;
    t.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    await t.pumpWidget(const MaterialApp(home: ManualSosScreen()));
    await t.pumpAndSettle();
    await t.scrollUntilVisible(find.text('Untracked SMS or call'), 180,
        scrollable: find.byType(Scrollable).first);
    expect(find.text('Untracked SMS or call'), findsOneWidget);
    await t.scrollUntilVisible(find.byType(TextField), 120,
        scrollable: find.byType(Scrollable).first);
    await t.enterText(find.byType(TextField), '+91 9123456780');
    await t.testTextInput.receiveAction(TextInputAction.done);
    await t.pumpAndSettle();
    final review = find.bySemanticsLabel('Review untracked SMS');
    await t.scrollUntilVisible(find.text('Review untracked SMS'), 120,
        scrollable: find.byType(Scrollable).first);
    await t.ensureVisible(review);
    await t.tap(review);
    await t.pumpAndSettle();
    expect(find.text('Review SMS to +919123456780'), findsOneWidget);
    expect(find.text('I need help. Please call me as soon as you can.'),
        findsOneWidget);
    final cancel = find.bySemanticsLabel('Go back');
    await t.ensureVisible(cancel);
    await t.tap(cancel);
    await t.pumpAndSettle();
    expect(requests, everyElement('GET'));
    await t.pumpWidget(const SizedBox());
  });

  test(
      'uncertain creation reuses account-scoped request; status, recipient attempts and closure are distinct',
      () async {
    final claims = base64UrlEncode(utf8.encode(jsonEncode({'sub': 'rider'})));
    FlutterSecureStorage.setMockInitialValues({'access_token': 'h.$claims.s'});
    ApiClient.setBaseUrl('https://api.example/api/v1');
    final original = ApiClient.client;
    addTearDown(() {
      ApiClient.client.close();
      ApiClient.client = original;
    });
    final creates = <Map<String, dynamic>>[];
    String? composerOutcome;
    var recipientStatus = 'REQUESTED', status = 'OPEN', exists = false;
    final expiry = now.add(const Duration(hours: 1));
    Map<String, dynamic> incident() => {
          'id': 'incident',
          'status': status,
          'expires_at': expiry.toIso8601String(),
          'recipients': [
            {
              'id': 'receipt',
              'contact_id': 'contact',
              'name': 'Anu',
              'phone_number': '+919123456780',
              'status': recipientStatus,
              'composer_outcome': composerOutcome,
              'ack_path': receiptPath
            }
          ]
        };
    ApiClient.client = MockClient((request) async {
      final path = request.url.path;
      if (path.endsWith('/sos') && request.method == 'GET') {
        return exists
            ? http.Response(jsonEncode(incident()), 200)
            : http.Response('', 204);
      }
      final body = jsonDecode(request.body) as Map<String, dynamic>;
      if (path.endsWith('/sos')) {
        creates.add(body);
        exists = true;
        if (creates.length == 1) throw http.ClientException('lost response');
      } else if (path.endsWith('/recipients/receipt/attempt')) {
        recipientStatus = body['status'];
        composerOutcome = body['composer_outcome'];
      } else if (path.endsWith('/incident/close')) {
        status = body['status'];
      } else {
        fail('Unexpected path $path');
      }
      return http.Response(jsonEncode(incident()), 200);
    });
    expect(await ManualSosService.latest(), isNull);
    await expectLater(ManualSosService.create({'contact'}), throwsException);
    expect((await ManualSosService.pending())!['contact_ids'], ['contact']);
    await expectLater(
        ManualSosService.create({'other'}), throwsFormatException);
    final prepared = await ManualSosService.create({'contact'});
    expect(creates.length, 2);
    expect(creates.first, creates.last);
    expect(creates.first.keys.toSet(), {'request_id', 'contact_ids'});
    expect(
        creates.first['request_id'],
        matches(RegExp(
            r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')));
    expect(await ManualSosService.pending(), isNull);
    expect(prepared.active(now), true);
    expect(prepared.active(expiry), false);
    expect(
        (await ManualSosService.attempt(
                'incident', 'receipt', SosComposeResult.unavailable))
            .recipients
            .single
            .status,
        'COMPOSER_FAILED');
    expect(
        (await ManualSosService.attempt(
                'incident', 'receipt', SosComposeResult.opened))
            .recipients
            .single
            .status,
        'COMPOSER_OPENED');
    for (final result in [
      SosComposeResult.cancelled,
      SosComposeResult.failed,
      SosComposeResult.sent
    ]) {
      await ManualSosService.attempt('incident', 'receipt', result);
      final reloaded = (await ManualSosService.latest())!.recipients.single;
      expect(reloaded.composerOutcome, result.nativeOutcome);
      expect(reloaded.statusLabel, sosOutcomeLabels[result.nativeOutcome]);
    }
    recipientStatus = 'ACKNOWLEDGED';
    expect((await ManualSosService.latest())!.recipients.single.statusLabel,
        sosStatusLabels['ACKNOWLEDGED']);
    expect((await ManualSosService.close('incident', 'CANCELLED')).active(now),
        false);
    expect((await ManualSosService.latest())!.status, 'CANCELLED');
  });
}
