import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/errors/exceptions.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/rental_pickup_schedule.dart';
import 'package:roadsync_mobile/services/rental_service.dart';

void main() {
  test('public schedule keeps split shifts and explicit motorcycle time zone',
      () async {
    final originalClient = ApiClient.client;
    ApiClient.setBaseUrl('http://localhost/api/v1');
    const info = {
      'timeZone': 'Asia/Kolkata',
      'windows': [
        {'day': 'FRIDAY', 'open': '09:00', 'close': '24:00'},
        {'day': 'MONDAY', 'open': '14:00', 'close': '18:00'},
        {'day': 'MONDAY', 'open': '09:00', 'close': '12:00'},
      ],
    };
    ApiClient.client = MockClient((request) async {
      expect(request.method, 'GET');
      expect(request.headers['Authorization'], isNull);
      expect(request.url.path, '/api/v1/rent/bikes/bike/pickup-schedule');
      return http.Response(jsonEncode({'schedule': info, 'revision': 5}), 200);
    });
    try {
      final schedule = (await RentalService.pickupSchedule('bike'))!;
      expect(schedule.timeZone, 'Asia/Kolkata');
      expect(schedule.windows.map((w) => w.label), [
        'Monday 09:00–12:00',
        'Monday 14:00–18:00',
        'Friday 09:00–24:00',
      ]);
      expect(RentalPickupSchedule.fromResponse({'schedule': null}), isNull);
      expect(() => RentalPickupSchedule.fromResponse({'version': 1}),
          throwsFormatException);
    } finally {
      ApiClient.client.close();
      ApiClient.client = originalClient;
    }
  });

  test('display preserves venue wall time and agreed offsets across DST', () {
    final pickup = rentalVenueTime('2031-11-02T01:15:00-04:00')!;
    final dropoff = rentalVenueTime('2031-11-02T01:30:00-05:00')!;
    expect(pickup.wallTime, DateTime.utc(2031, 11, 2, 1, 15));
    expect(dropoff.wallTime, DateTime.utc(2031, 11, 2, 1, 30));
    expect(pickup.utcOffset, 'UTC-04:00');
    expect(dropoff.utcOffset, 'UTC-05:00');
    expect(rentalVenueTime('2031-11-02T01:30:00'), isNull);
  });

  test('availability preserves local-time-derived instants and field feedback',
      () async {
    final originalClient = ApiClient.client;
    const pickup = '2030-11-25T09:00:00+05:30';
    const closing = '2030-11-25T18:00:00+05:30';
    var error = true;
    ApiClient.setBaseUrl('http://localhost/api/v1');
    ApiClient.client = MockClient((request) async {
      expect(request.url.queryParameters, {
        'startTime': '2030-11-25T03:30:00.000Z',
        'endTime': '2030-11-25T12:30:00.000Z',
      });
      if (error) {
        return http.Response(
            '{"field":"endTime","message":"Return is outside published pickup and return hours."}',
            400);
      }
      return http.Response(
          jsonEncode({
            'available': true,
            'pickupLocalTime': pickup,
            'returnLocalTime': closing,
            'pickupTimeZone': 'Asia/Kolkata',
          }),
          200);
    });
    try {
      await expectLater(
          RentalService.availableFor(
              'bike', DateTime.parse(pickup), DateTime.parse(closing)),
          throwsA(isA<ServerException>()
              .having((e) => e.field, 'time field', 'endTime')));
      error = false;
      final changedHours = await RentalService.checkAvailability(
          'bike', DateTime.parse(pickup), DateTime.parse(closing));
      expect(changedHours.available, isTrue);
      expect(changedHours.venueZone, 'Asia/Kolkata');
      expect(changedHours.pickupLocalTime, pickup);
      expect(changedHours.returnLocalTime, closing);
    } finally {
      ApiClient.client.close();
      ApiClient.client = originalClient;
    }
  });
}
