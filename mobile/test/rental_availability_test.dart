import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/errors/exceptions.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/rental_service.dart';

void check(bool condition, String message) {
  if (!condition) throw StateError(message);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
      'availability sends only the exact UTC interval and never treats a failed read as a conflict',
      () async {
    ApiClient.setBaseUrl('http://localhost/api/v1');
    final pickup = DateTime.parse('2029-02-01T06:00:00+05:30');
    final dropoff = DateTime.parse('2029-02-01T14:15:00+05:30');
    var calls = 0;
    ApiClient.client = MockClient((request) async {
      calls++;
      check(
          request.method == 'GET' &&
              request.url.path == '/api/v1/rent/bikes/bike-1/availability',
          'public per-bike read');
      check(
          !request.headers.containsKey('Authorization') && request.body.isEmpty,
          'public checks need no personal data');
      check(
          request.url.queryParameters.length == 2 &&
              request.url.queryParameters['startTime'] ==
                  pickup.toUtc().toIso8601String() &&
              request.url.queryParameters['endTime'] ==
                  dropoff.toUtc().toIso8601String(),
          'preserve exact instants');
      if (calls == 4) return http.Response('{}', 503);
      final body = switch (calls) {
        1 => {'available': true},
        2 => {'available': false},
        _ => {'available': 'false'}
      };
      return http.Response(jsonEncode(body), 200);
    });
    try {
      check(await RentalService.availableFor('bike-1', pickup, dropoff),
          'free interval');
      check(!await RentalService.availableFor('bike-1', pickup, dropoff),
          'occupied interval');
      try {
        await RentalService.availableFor('bike-1', pickup, dropoff);
        throw StateError('malformed response was accepted');
      } on FormatException {}
      try {
        await RentalService.availableFor('bike-1', pickup, dropoff);
        throw StateError('service failure was accepted');
      } on ServerException catch (e) {
        check(e.statusCode == 503,
            'server failure stays distinct from unavailable');
      }
      check(calls == 4, 'exactly four reads');
    } finally {
      ApiClient.client.close();
    }
  });
}
