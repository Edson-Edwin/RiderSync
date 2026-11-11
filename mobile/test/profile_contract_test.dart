import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image_picker/image_picker.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/screens/profile_screen.dart';
import 'package:roadsync_mobile/services/api_service.dart';
import 'package:roadsync_mobile/services/media_service.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'access'});
    ApiClient.setBaseUrl('http://localhost:8001/api/v1');
  });
  tearDown(() => ApiClient.client.close());

  test('relative media upload URL becomes an absolute profile avatar URL',
      () async {
    String? savedUrl;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/media/upload')) {
        expect(
            request.headers['content-type'], startsWith('multipart/form-data'));
        return http.Response(
            jsonEncode({
              'status': 'uploaded',
              'url': '/api/v1/media/files/avatar.png'
            }),
            201);
      }
      expect(request.method, 'PATCH');
      savedUrl = jsonDecode(request.body)['avatar_url'];
      return http.Response('{}', 200);
    });
    final url = await MediaService.upload(XFile.fromData(
        Uint8List.fromList([137, 80, 78, 71]),
        name: 'avatar.png'));
    await ApiService.updateProfile({'avatar_url': url});
    expect(savedUrl, 'http://localhost:8001/api/v1/media/files/avatar.png');
  });

  test('upload rejects unsupported or missing URLs', () async {
    for (final url in [null, 'data:image/png;base64,abc', 'https:avatar.png']) {
      ApiClient.client =
          MockClient((_) async => http.Response(jsonEncode({'url': url}), 201));
      await expectLater(
          MediaService.upload(
              XFile.fromData(Uint8List.fromList([1]), name: 'avatar.png')),
          throwsException);
    }
  });

  testWidgets('cleared optional profile fields remain cleared after reloading',
      (tester) async {
    var profile = <String, dynamic>{
      'id': 'me',
      'email': 'rider@example.com',
      'full_name': 'Avery Rider',
      'phone_number': '9876543210',
      'address': 'Old address'
    };
    Map<String, dynamic>? update;
    ApiClient.client = MockClient((request) async {
      if (request.method == 'PATCH') {
        update = Map<String, dynamic>.from(jsonDecode(request.body));
        // User.updateProfile preserves absent/null fields, but accepts empty strings.
        profile = {
          ...profile,
          for (final entry in update!.entries)
            if (entry.value != null) entry.key: entry.value
        };
      }
      return http.Response(jsonEncode(profile), 200);
    });
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme,
            home: Scaffold(body: ProfileScreen(onLogout: () {})))));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Edit profile'));
    await tester.pumpAndSettle();
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Phone number (optional)'), '');
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Address (optional)'), '');
    await tester.scrollUntilVisible(find.text('Save'), 200,
        scrollable: find.byType(Scrollable).last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(update, containsPair('phone_number', ''));
    expect(update, containsPair('address', ''));
    await tester.tap(find.text('Edit profile'));
    await tester.pumpAndSettle();
    expect(
        tester
            .widget<TextFormField>(
                find.widgetWithText(TextFormField, 'Phone number (optional)'))
            .controller!
            .text,
        isEmpty);
    expect(
        tester
            .widget<TextFormField>(
                find.widgetWithText(TextFormField, 'Address (optional)'))
            .controller!
            .text,
        isEmpty);
    expect(tester.takeException(), isNull);
  });
}
