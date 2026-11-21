import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/errors/exceptions.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/rental_service.dart';

void verify(bool condition, String failure) {
  if (!condition) throw StateError(failure);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final pickup = DateTime.parse('2031-02-10T10:00:00.123456+05:30');
  final end = pickup.add(const Duration(days: 2, microseconds: 1));
  final rates = {'HOURLY': 100.0, 'DAILY': 500.25, 'MONTHLY': 950.50};
  final listing = {
    'id': 'bike',
    'make': 'Hero',
    'model': 'X',
    'status': 'ACTIVE',
    'year': 2023,
    'latitude': 10.0,
    'longitude': 76.0,
    'hourlyPrice': 100,
    'dailyPrice': 500.25,
    'monthlyPrice': 950.50,
    'includedMileage': '300 km',
    'tripQuote': {
      'currency': 'INR',
      'pricingUnit': 'MONTHLY',
      'unitPrice': 950.50,
      'billableUnits': 1,
      'totalAmount': 950.50
    }
  };

  test(
      'dated public discovery preserves instants, rejects missing quotes and keeps comparable INR totals',
      () async {
    ApiClient.setBaseUrl('http://localhost/api/v1');
    int calls = 0;
    final old = ApiClient.client;
    ApiClient.client = MockClient((request) async {
      calls++;
      final q = request.url.queryParameters;
      verify(
          !request.headers.containsKey('Authorization') &&
              q['sort'] == 'price_asc' &&
              q['pricing'] == 'ALL',
          'unexpected search scope');
      verify(
          q['startTime'] == pickup.toUtc().toIso8601String() &&
              q['endTime'] == end.toUtc().toIso8601String(),
          'search changed either instant');
      final offer = calls == 1 ? listing : {...listing, 'tripQuote': null};
      return http.Response(
          jsonEncode({
            'data': [offer],
            'total': 1,
            'total_pages': 1
          }),
          200);
    });
    try {
      Future<RentalPage> search({DateTime? from, DateTime? to}) =>
          RentalService.nearby(
              latitude: 10,
              longitude: 76,
              sort: 'price_asc',
              start: from,
              end: to);
      final result = (await search(from: pickup, to: end)).listings.single;
      verify(
          result.tripQuote?.unit == 'MONTHLY' &&
              result.tripQuote?.amounts['totalAmount'] == '950.50',
          'monthly offer was replaced by hourly');
      verify(
          result.terms['Included distance'] == '300 km' &&
              result.terms['Pickup hours'] == 'Not specified',
          'missing terms were turned into promises');
      try {
        await search(from: pickup, to: end);
        throw StateError('undated fallback was treated as available');
      } on FormatException {}
      try {
        await search(from: pickup);
        throw StateError('partial dates were searched');
      } on FormatException {}
      verify(calls == 2, 'partial dates reached discovery');
      final daily = RentalTripQuote.cheapest(rates, 'DAILY', pickup, end)!;
      verify(daily.units == 3 && daily.amounts['totalAmount'] == '1500.75',
          'partial day was rounded down');
      verify(
          RentalTripQuote.cheapest({'HOURLY': 10, 'DAILY': 10}, 'ALL', pickup,
                      pickup.add(const Duration(minutes: 30)))!
                  .unit ==
              'HOURLY',
          'unstable tie');
    } finally {
      ApiClient.client.close();
      ApiClient.client = old;
    }
  });

  test(
      'original request retry preserves automatic tier, quote, and reviewed terms after restart',
      () async {
    final payload = base64UrlEncode(utf8.encode(jsonEncode({'sub': 'renter'})));
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'header.$payload.sig'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    final old = ApiClient.client;
    final bodies = <String>[];
    final keys = <String?>[];
    ApiClient.client = MockClient((request) async {
      bodies.add(request.body);
      keys.add(request.headers['Idempotency-Key']);
      if (bodies.length == 1) throw http.ClientException('lost response');
      return http.Response('{"id":"booking"}', 200);
    });
    try {
      final quote = {
        ...reviewedRentalQuote(950.50, 1),
        'pricingSelection': 'ALL'
      };
      final first = RentalBookingRequest(
          now: () => pickup.subtract(const Duration(days: 1)));
      try {
        await first.submit(
            listingId: 'bike',
            start: pickup,
            end: end,
            pricingUnit: 'MONTHLY',
            reviewedTermsKey: 'terms-A',
            reviewedQuote: quote);
        throw StateError('uncertain success');
      } on NetworkException {}
      final app = RentalBookingRequest(now: () => pickup);
      final saved = await app.restore('bike');
      verify(
          saved?.reviewedTermsKey == 'terms-A', 'terms missing after reload');
      await app.submit(
          listingId: 'bike',
          start: pickup,
          end: end,
          pricingUnit: 'MONTHLY',
          retryKey: saved!.key);
      verify(
          keys.length == 2 &&
              keys.first == keys.last &&
              bodies.first == bodies.last,
          'original reviewed selection was not replayed');
      final body = jsonDecode(bodies.last);
      verify(
          body['reviewedTermsKey'] == 'terms-A' &&
              body['pricingUnit'] == 'MONTHLY' &&
              body['reviewedQuote']['pricingSelection'] == 'ALL',
          'lost quote/terms protection');
    } finally {
      ApiClient.client.close();
      ApiClient.client = old;
    }
  });
}
