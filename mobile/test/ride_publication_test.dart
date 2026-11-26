import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/errors/exceptions.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/services/api_service.dart';
import 'package:roadsync_mobile/services/ride_publication_service.dart';

String token(String account) =>
    'test.${base64Url.encode(utf8.encode(jsonEncode({'sub': account})))}.test';
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': token('first')});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() {
    ApiClient.client.close();
  });

  test(
      'recovers one committed ride with its saved key and body after reopening or changing accounts',
      () async {
    final rows = <String, String>{};
    final sent = <String>[];
    var drop = true;
    ApiClient.client = MockClient((request) async {
      final key = request.headers['Idempotency-Key']!;
      expect(key, matches(RegExp(r'^[0-9a-f-]{36}$')));
      sent.add(request.body);
      final id = rows.putIfAbsent(key, () => 'ride-${rows.length + 1}');
      if (drop) {
        drop = false;
        throw http.ClientException('response lost');
      }
      return http.Response(jsonEncode({'id': id, 'title': 'Sunday'}), 200);
    });
    final body = {'title': 'Sunday', 'departure_mode': 'IMMEDIATE'};
    await expectLater(
        ApiService.createRide(body), throwsA(isA<NetworkException>()));
    final key = (await RidePublicationService.pendingKey())!;
    await SecureStorage.saveTokens(accessToken: token('second'));
    expect(await RidePublicationService.pendingKey(), isNull);
    await expectLater(RidePublicationService.publish(null, retryKey: key),
        throwsFormatException);
    await SecureStorage.saveTokens(accessToken: token('first'));
    await expectLater(
        ApiService.createRide({'title': 'Edited'}), throwsFormatException);
    expect(sent, hasLength(1));
    expect((await RidePublicationService.publish(null, retryKey: key)).id,
        'ride-1');
    expect(sent[0], sent[1]);
    expect(rows, hasLength(1));
    expect(await RidePublicationService.pendingKey(), isNull);
    expect((await ApiService.createRide(body)).id, 'ride-2');
    expect(rows, hasLength(2));
  });

  test(
      'preserves an incomplete confirmation and dismisses only the matching request',
      () async {
    ApiClient.client = MockClient((_) async => http.Response('{}', 200));
    await expectLater(
        ApiService.createRide({'title': 'Sunday'}), throwsFormatException);
    final key = (await RidePublicationService.pendingKey())!;
    await RidePublicationService.dismiss('other');
    expect(await RidePublicationService.pendingKey(), key);
    await RidePublicationService.dismiss(key);
    expect(await RidePublicationService.pendingKey(), isNull);
  });
}
