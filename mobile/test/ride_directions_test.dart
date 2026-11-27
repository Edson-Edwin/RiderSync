import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/models/rejoin_plan.dart';
import 'package:roadsync_mobile/widgets/event_venue.dart';
import 'package:roadsync_mobile/models/ride_directions.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/services/routing_service.dart';

void check(bool value, String message) {
  if (!value) throw StateError(message);
}

RideModel ride(List<int> order,
        {String profile = 'motorcycle', double shift = 0}) =>
    RideModel(
        id: 'r',
        creatorId: 'u',
        title: 'A ride',
        vehicleProfile: profile,
        waypoints: [
          for (final i in order)
            WaypointModel(
                id: 'wp-$i',
                name: 'Stop $i',
                order: i,
                latitude: 8.0 + i,
                longitude: 75.0 + i + shift)
        ]);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
      'mobile Maps links preserve actual stop order and never silently truncate longer plans',
      () {
    final plan = RideDirections(ride([3, 0, 2, 4, 1]));
    final all = plan.directions()!;
    check(
        all.host == 'www.google.com' &&
            all.scheme == 'https' &&
            all.queryParameters['travelmode'] == 'driving',
        'Maps transport or profile');
    check(
        all.queryParameters['origin'] == '8.0,75.0' &&
            all.queryParameters['destination'] == '12.0,79.0',
        'endpoints were swapped');
    check(all.queryParameters['waypoints'] == '9.0,76.0|10.0,77.0|11.0,78.0',
        'intermediate order changed');
    final long = RideDirections(ride([5, 4, 3, 2, 1, 0]));
    check(
        long.directions() == null, 'an external app might silently drop stops');
    for (var i = 0; i < 5; i++) {
      final leg = long.directions(leg: i)!.queryParameters;
      check(
          leg['origin'] == long.coordinate(long.stops[i]) &&
              leg['destination'] == long.coordinate(long.stops[i + 1]) &&
              !leg.containsKey('waypoints') &&
              !leg.containsKey('ride_id'),
          'leg passed other destinations or ride metadata');
    }
    check(
        plan.matches(ride([0, 1, 2, 3, 4])) &&
            !plan.matches(ride([0, 1, 2, 3, 4], shift: 0.01)),
        'stale coordinates accepted');
    check(
        !RideDirections(ride([0, 0, 1])).usable &&
            !RideDirections(ride([0, 100])).usable,
        'invalid waypoint order or coordinates');
    check(long.directions(leg: 5) == null && long.directions(leg: -1) == null,
        'out-of-range leg');
  });

  test(
      'iPhone routes preserve reviewed legs, travel mode and agreed destination',
      () {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    final ordered = RideDirections(ride([2, 0, 1]));
    expect(ordered.directions(), isNull);
    final leg = ordered.directions(leg: 1)!;
    expect(leg.host, 'maps.apple.com');
    expect(leg.queryParameters,
        {'saddr': '9.0,76.0', 'daddr': '10.0,77.0', 'dirflg': 'd'});
    final walk = RideDirections(ride([0, 1], profile: 'foot')).directions()!;
    expect(walk.queryParameters['dirflg'], 'w');
    final bike = RideDirections(ride([0, 1], profile: 'bike')).directions()!;
    expect(bike.queryParameters['travelmode'], 'bicycling');
    final agreed = RejoinPlan.fromJson({
      'id': 'id',
      'user_id': 'rider',
      'revision': 1,
      'status': 'ACCEPTED',
      'latitude': 10,
      'longitude': 77
    });
    expect(agreed.directions!.queryParameters,
        {'daddr': '10.0,77.0', 'dirflg': 'd'});
    final pin = const EventVenue(
            venue: {'latitude': 10, 'longitude': 77, 'name': 'Private club'})
        .mapLink!;
    expect(pin.host, 'maps.apple.com');
    expect(pin.queryParameters, {'ll': '10,77', 'q': '10,77'});
  });

  test(
      'straight-line and legacy responses cannot masquerade as motorcycle turn instructions',
      () {
    final raw = <String, dynamic>{
      'geometry': {
        'type': 'LineString',
        'coordinates': [
          [75, 8],
          [76, 9]
        ]
      },
      'distance_meters': 2000,
      'eta_formatted': '8 mins',
      'instructions': [
        {'text': 'Continue to destination'}
      ]
    };
    final profiles = {
      'requested_profile': 'motorcycle',
      'provider': 'osrm',
      'effective_profile': 'driving',
      'route_kind': 'road',
      'motorcycle_access_verified': false
    };
    final road = RouteResult.fromJson({...raw, 'routing': profiles});
    check(
        !road.straightLine &&
            road.profileLabel.contains('car routing') &&
            road.instructions.length == 1,
        'incorrect car routing basis');
    for (final fallback in [
      {'approximate': true},
      {
        'routing': {...profiles, 'route_kind': 'straight_line'}
      },
      {'eta_formatted': 'Estimated (Haversine fallback)'}
    ]) {
      final result = RouteResult.fromJson({...raw, ...fallback});
      check(
          result.straightLine &&
              result.points.isEmpty &&
              result.duration.isEmpty &&
              result.instructions.isEmpty,
          'synthetic route escaped');
    }
    final old = RouteResult.fromJson(raw);
    check(
        old.profileLabel.contains('profile unavailable') &&
            old.instructions.isEmpty,
        'legacy metadata claimed confirmed guidance');
    try {
      RouteResult.fromJson({
        ...raw,
        'geometry': {
          'coordinates': [
            [1000, 2],
            [3, 4]
          ]
        }
      });
      throw StateError('invalid geometry accepted');
    } on FormatException {}
  });
}
