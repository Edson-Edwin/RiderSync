import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/screens/account_privacy_screen.dart';

void main() {
  setUp(() {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'fixture-owner'});
    ApiClient.setBaseUrl('https://fixture.invalid');
  });
  tearDown(() => ApiClient.client.close());

  testWidgets(
      'export, cancelled share, deletion confirmation and receipt lookup',
      (t) async {
    await t.binding.setSurfaceSize(const Size(420, 1400));
    addTearDown(() => t.binding.setSurfaceSize(null));
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    final requests = <String>[];
    ApiClient.client = MockClient((r) async {
      expect(r.headers['Authorization'], 'Bearer fixture-owner');
      requests.add(r.url.pathSegments.last);
      if (r.method == 'GET') {
        return http.Response(
            jsonEncode([
              {
                'category': 'ACCOUNT_DELETION',
                'id': 'case-1',
                'status': 'IN_REVIEW'
              },
              {'category': 'MODERATION', 'id': 'private-case', 'status': 'OPEN'}
            ]),
            200);
      }
      final body = jsonDecode(r.body);
      expect(body['password'], 'fixture-password');
      if (r.url.path.endsWith('export')) {
        expect(body['code'], 'fixture-code');
        return http.Response('{"profile":"fixture-rider"}', 200);
      }
      expect(body['confirmation'], 'DELETE');
      return http.Response('{"id":"case-1","status":"OPEN"}', 200);
    });
    await t.pumpWidget(const MaterialApp(home: AccountPrivacyScreen()));
    final fields = find.byType(TextField);
    await t.enterText(fields.at(0), 'fixture-password');
    await t.enterText(fields.at(1), 'fixture-code');
    Future<void> tap(String label) async {
      final target = find.text(label);
      await t.ensureVisible(target);
      await t.tap(target);
      await t.pumpAndSettle();
    }

    await tap('View account export');
    expect(t.widget<SelectableText>(find.byType(SelectableText)).data,
        contains('fixture-rider'));
    const share = MethodChannel('io.ridersync.mobile/share');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(share, (call) async {
      expect(call.method, 'shareText');
      expect(call.arguments['text'], contains('fixture-rider'));
      return false;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(share, null));
    await tap('Share private export…');
    expect(find.text('Sharing cancelled.'), findsOneWidget);
    await tap('Hide exported data');
    expect(find.byType(SelectableText), findsNothing);
    await t.enterText(fields.first, 'fixture-password');
    await tap('Request account deletion');
    expect(requests, ['export']);
    await t.enterText(fields.at(2), 'DELETE');
    await tap('Request account deletion');
    expect(find.text('Deletion request case-1 · OPEN'), findsOneWidget);
    await tap('Check deletion request status');
    expect(find.text('Deletion request case-1 · IN_REVIEW'), findsOneWidget);
    expect(find.textContaining('private-case'), findsNothing);
    debugDefaultTargetPlatformOverride = null;
  });

  testWidgets('a delayed export cannot render under another account',
      (t) async {
    final reply = Completer<http.Response>();
    ApiClient.client = MockClient((_) => reply.future);
    await t.pumpWidget(const MaterialApp(home: AccountPrivacyScreen()));
    await t.enterText(find.byType(TextField).first, 'fixture-password');
    await t.tap(find.text('View account export'));
    await t.pump();
    await SecureStorage.saveTokens(accessToken: 'second-account');
    reply.complete(http.Response('{"profile":"departed rider"}', 200));
    await t.pumpAndSettle();
    expect(find.byType(SelectableText), findsNothing);
  });
}
