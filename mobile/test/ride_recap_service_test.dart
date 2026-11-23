import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/ride_recap_service.dart';

void require(bool valid, String message) {
  if (!valid) throw StateError(message);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
      'recap approval, publication, removal and template use the exact private ride revision',
      () async {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'private-rider'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    const revision = 'e837f630-0142-4694-b5e6-000000000001',
        photo = 'e837f630-0142-4694-b5e6-000000000002';
    const token = 'e837f630-0142-4694-b5e6-000000000003';
    const web = 'https://ridersync.example';
    final state = {
      'owner': true,
      'approved': true,
      'revision': revision,
      'link_token': token,
      'my_photos': [photo],
      'approvals': 1,
      'required': 1,
      'arrivals': [
        {'user_id': 'rider', 'reported': true}
      ],
      'preview': {
        'planned_km': 50.2,
        'planned_stops': 3,
        'photos': [
          {'id': photo, 'media_type': 'image/png', 'image': 'AQI='}
        ]
      }
    };
    final old = ApiClient.client;
    final seen = <String>[];
    ApiClient.client = MockClient((r) async {
      require(r.headers['Authorization'] == 'Bearer private-rider',
          'missing private session');
      require(r.url.path.contains('/rides/r%2Fa/recap'), 'ride scope changed');
      if (r.method == 'GET') {
        if (r.url.path.endsWith('/draft-template'))
          return http.Response(
              jsonEncode({
                'privacy': 'PRIVATE',
                'title': 'Weekend',
                'vehicle_profile': 'cruiser',
                'briefing': {},
                'waypoints': [
                  {
                    'name': 'Meeting',
                    'latitude': 8,
                    'longitude': 75,
                    'stop_plan': {}
                  }
                ],
                'scheduled_at': '2031-01-01T12:00:00Z',
                'join_code': 'do not copy'
              }),
              200);
        return http.Response(jsonEncode(state), 200);
      }
      seen.add('${r.method} ${r.url.pathSegments.last}');
      if (r.method == 'DELETE')
        require(r.url.queryParameters['revision'] == revision,
            'missing removal revision');
      else {
        final data = jsonDecode(r.body);
        if (r.url.path.endsWith('/arrival'))
          require(data.length == 1 && data['reported'] == true,
              'arrival included extra sharing data');
        else
          require(data['revision'] == revision, 'stale revision not pinned');
      }
      return http.Response('', 204);
    });
    try {
      const api = RideRecapService('r/a');
      final recap = await api.read();
      require(
          recap.arrivals['rider'] == true &&
              recap.preview!.photos.single.bytes.length == 2,
          'bad private preview');
      require(
          publicRecapLink(Uri.parse(web), recap.token).toString() ==
              '$web/recap#$token',
          'token must stay in fragment');
      require(
          publicRecapLink(Uri.parse('http://example.test'), token) == null &&
              publicRecapLink(Uri.parse(web), 'bad') == null,
          'unsafe public link');
      await api.arrival(true);
      await api.prepare(true, revision);
      await api.approve(revision, true);
      await api.publish(revision, false);
      await api.upload(revision, photo, Uint8List.fromList([1, 2]));
      await api.remove(revision, photo);
      final seed = await api.template();
      require(
          seed.date == null &&
              seed.secretCode == null &&
              seed.isPrivate == true &&
              seed.waypoints.single.name == 'Meeting',
          'template leaked original ride settings');
      try {
        await api.upload(revision, photo, Uint8List(maxRecapBytes + 1));
        throw StateError('oversize sent');
      } on FormatException {}
      require(seen.length == 6, 'unexpected mutation');
      try {
        RideRecap.parse({
          ...state,
          'preview': {
            ...(state['preview'] as Map),
            'extra_public_data': 'unreviewed'
          }
        });
        throw StateError('approved invisible public data');
      } on FormatException {}
    } finally {
      ApiClient.client.close();
      ApiClient.client = old;
    }
  });
}
