import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/models/ride_camera_follow.dart';

void main() {
  test('follow picker contains only other accepted ride participants', () {
    final roster = acceptedFollowRoster([
      {'user_id': 'self', 'status': 'ACCEPTED', 'full_name': 'Viewer'},
      {'user_id': 'invited', 'status': 'INVITED', 'full_name': 'Invited'},
      {'user_id': 'waitlisted', 'status': 'WAITLISTED', 'full_name': 'Waiting'},
      {'user_id': 'left', 'status': 'LEFT', 'full_name': 'Left'},
      {'user_id': 'other', 'status': 'ACCEPTED', 'full_name': 'Asha'},
    ], 'self');

    expect(roster.keys, ['other']);
    expect(roster['other']?.name, 'Asha');
  });

  test('camera follows only a fresh position with an unexpired sharing grant',
      () {
    final now = DateTime.utc(2031);
    final location = <String, dynamic>{
      'ride_id': 'ride',
      'user_id': 'other',
      'latitude': 8.0,
      'longitude': 76.0,
      'sharing_remaining_seconds': 20,
      'age_seconds': 5,
    };
    FollowPoint? point(Map fix,
            {bool active = true,
            bool visible = true,
            Duration elapsed = Duration.zero}) =>
        followableRiderPoint(
            rideId: 'ride',
            riderId: 'other',
            positions: [fix],
            sinceResponse: elapsed,
            now: now,
            active: active,
            visible: visible);

    expect(point(location), (latitude: 8.0, longitude: 76.0));
    expect(point(location, active: false), isNull);
    expect(point(location, visible: false), isNull);
    expect(point({...location, 'ride_id': 'different-ride'}), isNull);
    expect(point({...location, 'user_id': 'another-rider'}), isNull);
    expect(point({...location, 'offline': true}), isNull);
    expect(point({...location, 'speed_kmh': -1}), isNull);
    expect(point({...location, 'sharing_remaining_seconds': null}), isNull);
    expect(point({...location, 'latitude': double.nan}), isNull);
    expect(point(location, elapsed: const Duration(seconds: 20)), isNull);
    expect(
        point({...location, 'age_seconds': 15},
            elapsed: const Duration(milliseconds: 1)),
        isNull);
  });
}
