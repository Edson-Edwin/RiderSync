import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/event_trip_service.dart';

void check(bool value, String reason) {
  if (!value) throw StateError(reason);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  FlutterSecureStorage.setMockInitialValues({'access_token': 'test'});
  ApiClient.setBaseUrl('http://localhost/api/v1');
  final itinerary = {
    'event_id': 'e',
    'revision': 7,
    'saved': true,
    'event': {
      'id': 'e',
      'availability': 'AVAILABLE',
      'rsvp_status': 'WAITLISTED'
    },
    'ride': {
      'id': 'r',
      'availability': 'INACCESSIBLE',
      'title': 'Private ride'
    },
    'rental': {
      'id': 'b',
      'availability': 'UNAVAILABLE',
      'pickup_location': 'Private address'
    },
    'checks': [
      {
        'code': 'UNAVAILABLE',
        'level': 'CHECK',
        'message': 'Check the rental details.'
      }
    ]
  };
  test('ride owner lists and withdraws consent without reading the event',
      () async {
    final requests = <http.Request>[];
    var consent = true;
    ApiClient.client = MockClient((r) async {
      requests.add(r);
      if (r.method == 'GET' &&
          r.url.path.endsWith('/rides/ride/event-listings')) {
        return http.Response(
            jsonEncode({
              'listings': [
                if (consent) {'event_id': 'private-event', 'revision': 4}
              ],
              'has_more': false
            }),
            200);
      }
      if (r.method == 'POST' &&
          r.url.path.endsWith('/event-groups/private-event/ride/withdraw')) {
        check(jsonDecode(r.body)['expected_revision'] == 4,
            'withdraw reviewed listing');
        consent = false;
        return http.Response(
            '{"groups":[],"organizer":false,"attending":false}', 200);
      }
      throw StateError('Unexpected event disclosure ${r.url}');
    });
    final page = await EventTravelService.ownerListings('ride', 1);
    final row = page.entries.single;
    check(requests.first.url.queryParameters['page'] == '1' && row.length == 2,
        'owner references only');
    await EventTravelService(row['event_id'])
        .groupAction('ride', 'withdraw', row['revision']);
    check(
        (await EventTravelService.ownerListings('ride', 0)).entries.isEmpty &&
            requests.length == 3,
        'owner sees refresh after withdrawal independently');
  });
  test(
      'source changes are acknowledged with the same links and revision, while conflicts stay visible',
      () async {
    final conflict = {
      'code': 'PICKUP_AFTER_DEPARTURE',
      'level': 'CONFLICT',
      'message': 'Pickup is after departure.'
    };
    final changed = {
      'code': 'RENTAL_CHANGED',
      'level': 'CHECK',
      'message': 'Review the new booking details.'
    };
    final trip = EventTrip.fromJson({
      ...itinerary,
      'checks': [conflict, changed]
    });
    check(trip.hasSourceChanges, 'source changes require a review');
    ApiClient.client = MockClient((r) async {
      final payload = jsonDecode(r.body);
      check(
          r.method == 'PUT' &&
              payload['expected_revision'] == 7 &&
              payload['ride_id'] == 'r' &&
              payload['booking_id'] == 'b',
          'retain both saved links during review');
      return http.Response(
          jsonEncode({
            ...itinerary,
            'revision': 8,
            'checks': [conflict]
          }),
          200);
    });
    final reviewed = await EventTravelService('e')
        .link(trip, rideId: trip.rideId, bookingId: trip.bookingId);
    check(
        !reviewed.hasSourceChanges &&
            reviewed.checks.single['level'] == 'CONFLICT',
        'a review leaves timing conflicts visible');
  });
  test(
      'saved trip index is current-user scoped, paginated and contains no source snapshots',
      () async {
    ApiClient.client = MockClient((r) async {
      check(
          r.url.path.endsWith('/rides/me/event-trips') &&
              r.url.queryParameters['page'] == '2',
          'scoped index');
      return http.Response(
          jsonEncode({
            'trips': [
              {
                'event_id': 'e',
                'updated_at': '2028-01-12T00:00:00Z',
                'private_title': 'deleted'
              }
            ],
            'has_more': true
          }),
          200);
    });
    final page = await EventTravelService.saved(2);
    check(
        page.hasMore &&
            page.entries.single.length == 2 &&
            page.entries.single['event_id'] == 'e',
        'minimal saved row');
  });
  test(
      'unavailable sources drop cached private details; save and unlink use the reviewed revision',
      () async {
    final requests = <http.Request>[];
    ApiClient.client = MockClient((r) async {
      requests.add(r);
      return http.Response(jsonEncode(itinerary), 200);
    });
    final api = EventTravelService('e');
    final trip = await api.trip();
    check(
        trip.event['rsvp_status'] == 'WAITLISTED' &&
            trip.checks.single['level'] == 'CHECK',
        'per-source status and server checks');
    check(
        trip.ride!['id'] == 'r' &&
            !trip.ride!.containsKey('title') &&
            !trip.rental!.containsKey('pickup_location'),
        'inaccessible sources only retain linkage');
    await api.link(trip, rideId: 'r', bookingId: null);
    await api.discard(trip);
    check(requests.map((r) => r.method).join('/') == 'GET/PUT/DELETE',
        'no downstream mutation');
    final b = jsonDecode(requests[1].body);
    check(
        b['expected_revision'] == 7 &&
            b['ride_id'] == 'r' &&
            b.containsKey('booking_id') &&
            b['booking_id'] == null,
        'unlink only changed leg');
    check(requests[2].url.queryParameters['expected_revision'] == '7',
        'stale discard guarded');
  });
  test(
      'directory projects only released rides or personal proposals; request contains no booking data',
      () async {
    final raw = {
      'organizer': false,
      'attending': false,
      'page': 1,
      'has_more': true,
      'groups': [
        {'ride_id': 'r', 'can_lead': false, 'state': 'LISTED', 'revision': 3},
        {
          'ride_id': 'hidden',
          'can_lead': false,
          'state': 'PROPOSED',
          'revision': 2
        },
        {
          'ride_id': 'mine',
          'can_lead': true,
          'state': 'PROPOSED',
          'revision': 1
        }
      ]
    };
    final requests = <http.Request>[];
    ApiClient.client = MockClient((r) async {
      requests.add(r);
      return http.Response(jsonEncode(raw), 200);
    });
    final api = EventTravelService('e'), feed = await api.directory(page: 1);
    check(
        feed.groups.single['ride_id'] == 'mine' &&
            feed.hasMore &&
            requests.first.url.queryParameters['page'] == '1',
        'nonattendee sees own proposal only');
    final released = EventGroups.fromJson({...raw, 'attending': true});
    check(
        released.groups.length == 2 &&
            released.groups.every((g) => g['ride_id'] != 'hidden'),
        'other private proposals are not visible');
    await api.groupAction('r', 'request-invite', 3);
    check(
        requests.last.url.path.endsWith('/event-groups/e/r/request-invite') &&
            requests.last.body == '{"expected_revision":3}',
        'explicit invite request is separate from RSVP, joining or rental');
  });
}
