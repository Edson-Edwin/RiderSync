import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/core/errors/exceptions.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/notification_service.dart';

void check(bool condition, String reason) {
  if (!condition) throw StateError(reason);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const ride = 'da723af8-b960-4ff4-aa7d-b87b76c986f3';
  final sample = {
    'id': 'notice',
    'kind': 'RIDE_INVITED',
    'object_type': 'ride',
    'object_id': ride,
    'title': 'Ride invitation',
    'created_at': '2030-02-17T01:00:00Z',
    'email_status': 'ACCEPTED'
  };
  test(
      'history uses signed-in pagination, recognizes private invitations and distinguishes provider acceptance',
      () async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    ApiClient.client = MockClient((r) async {
      check(r.headers['Authorization'] == 'Bearer test', 'authenticated');
      check(r.url.path == '/api/v1/notifications/me' && r.url.query == 'page=2',
          'requested page');
      return http.Response(
          jsonEncode({
            'items': [sample],
            'has_more': false
          }),
          200);
    });
    final result = await NotificationService.history(2);
    check(
        !result.more &&
            result.items.single.target == NotificationTarget.invitation,
        'private invitation');
    check(result.items.single.delivery == 'Email accepted by provider',
        'acceptance does not imply delivery');
    check(
        TripNotice.fromJson({...sample, 'object_id': 'https://outside/ride'})
                .target ==
            null,
        'unsafe link');
    check(
        TripNotice.fromJson({...sample, 'object_type': 'unexpected'}).target ==
            null,
        'unknown destination');
  });
  test(
      'operational preferences preserve the selected IANA time zone and lead time independently of marketing',
      () async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test'});
    ApiClient.client = MockClient((r) async {
      check(
          r.method == 'POST' &&
              r.url.path.endsWith('/notifications/me/preferences'),
          'save endpoint');
      final body = jsonDecode(r.body) as Map;
      check(
          body.length == 3 &&
              body['time_zone'] == 'Europe/London' &&
              body['reminder_minutes'] == 1440,
          'preferences');
      return http.Response(r.body, 200);
    });
    final saved = await NotificationService.save(
        const NoticePreferences(true, 'Europe/London', 1440));
    check(
        saved.email && saved.zone == 'Europe/London', 'server acknowledgement');
  });
  test('an inbox response from the previous signed-in account is discarded',
      () async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'first'});
    ApiClient.client = MockClient((r) async {
      await SecureStorage.saveTokens(accessToken: 'second');
      return http.Response(
          jsonEncode({
            'items': [sample],
            'has_more': false
          }),
          200);
    });
    try {
      await NotificationService.history(0);
      throw StateError('previous account history was returned');
    } on UnauthorizedException {
      /* Caller must reopen the current account inbox. */
    }
  });
}
