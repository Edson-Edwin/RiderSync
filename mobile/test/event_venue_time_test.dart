import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/event_venue_time.dart';
import 'package:roadsync_mobile/services/event_venue_time_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('Kathmandu start and overnight end preserve the venue date and offset',
      () {
    final event = EventVenueClock.fromEvent({
      'venue_time_zone': 'Asia/Kathmandu',
      'start_at': '2030-10-01T01:15:00Z',
      'end_at': '2030-10-01T19:15:00Z',
      'venue_start_at': '2030-10-01T07:00:00+05:45',
      'venue_end_at': '2030-10-02T01:00:00+05:45',
    });
    final venueStart = event.venueStart!;
    expect(event.zone, 'Asia/Kathmandu');
    expect(venueStart.instant, DateTime.utc(2030, 10, 1, 1, 15));
    expect(venueStart.wallTime, DateTime.utc(2030, 10, 1, 7));
    expect(venueStart.offsetLabel, 'UTC+05:45');
    expect(event.venueEnd!.wallTime, DateTime.utc(2030, 10, 2, 1));
    // Simulate the wall clocks of devices viewing from Kolkata and Kathmandu.
    expect(
        venueStart.differsFromDevice(DateTime.utc(2030, 10, 1, 6, 45)), isTrue);
    expect(venueStart.differsFromDevice(DateTime.utc(2030, 10, 1, 7)), isFalse);
    expect(eventWallMinute(venueStart.wallTime), '2030-10-01T07:00');
  });

  test('legacy events keep absolute times without inventing a venue timezone',
      () {
    final old = EventVenueClock.fromEvent({'start_at': '2030-10-01T01:15:00Z'});
    expect(old.start, DateTime.utc(2030, 10, 1, 1, 15));
    expect(old.zone, isNull);
    expect(old.end, isNull);
    expect(old.venueStart, isNull);
    expect(EventVenueClock.fromEvent({'start_at': '2030-10-01T01:15:00'}).start,
        isNull);
    final inconsistent = EventVenueClock.fromEvent({
      'venue_time_zone': 'Asia/Kathmandu',
      'start_at': '2030-10-01T01:15:00Z',
      'venue_start_at': '2030-10-01T07:10:00+05:45',
    });
    expect(inconsistent.venueStart, isNull);
    expect(EventVenueTime.parse('2030-02-30T07:00:00+05:45'), isNull);
    expect(EventVenueTime.parse('2030-10-01T07:00:00-00:00'), isNull);
  });

  test(
      'DST preserves both overlap choices and keeps gaps distinct from missing fields',
      () {
    final result = EventVenueResolution.fromResponse({
      'start': [
        {
          'instant': '2030-11-03T06:30:00Z',
          'venue_time': '2030-11-03T01:30:00-05:00',
        },
        {
          'instant': '2030-11-03T05:30:00Z',
          'venue_time': '2030-11-03T01:30:00-04:00',
        },
      ],
      'end': [],
    });
    expect(result.start!.map((row) => row.offsetLabel),
        ['UTC-04:00', 'UTC-05:00']);
    expect(result.start!.map((row) => eventWallMinute(row.wallTime)),
        ['2030-11-03T01:30', '2030-11-03T01:30']);
    expect(result.end, isEmpty);
    expect(EventVenueResolution.fromResponse({}).end, isNull);
  });

  test('resolver distinguishes a picked wall time from a stored instant',
      () async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'organizer'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    final originalClient = ApiClient.client;
    var requests = 0;
    ApiClient.client = MockClient((request) async {
      requests++;
      expect(request.method, 'POST');
      expect(request.url.path, '/api/v1/events/schedule/resolve');
      expect(request.headers['Authorization'], 'Bearer organizer');
      expect(jsonDecode(request.body), {
        'venue_time_zone': 'Asia/Kathmandu',
        'start_local': '2030-10-01T07:00',
        'end_instant': '2030-10-01T19:15:00.000Z',
      });
      return http.Response(
          jsonEncode({
            'start': [
              {
                'instant': '2030-10-01T01:15:00Z',
                'venue_time': '2030-10-01T07:00:00+05:45',
              }
            ],
            'end': [
              {
                'instant': '2030-10-01T19:15:00Z',
                'venue_time': '2030-10-02T01:00:00+05:45',
              }
            ],
          }),
          200);
    });
    try {
      final result = await EventVenueTimeService.resolve(
          zone: 'Asia/Kathmandu',
          startWall: DateTime.utc(2030, 10, 1, 7),
          endInstant: DateTime.utc(2030, 10, 1, 19, 15));
      expect(result.end!.single.instant, DateTime.utc(2030, 10, 1, 19, 15));
      expect(result.end!.single.wallTime, DateTime.utc(2030, 10, 2, 1));
      await expectLater(
          EventVenueTimeService.resolve(
              zone: 'Asia/Kathmandu',
              startWall: DateTime.utc(2030),
              startInstant: DateTime.utc(2030)),
          throwsArgumentError);
      expect(requests, 1);
    } finally {
      ApiClient.client.close();
      ApiClient.client = originalClient;
    }
  });
}
