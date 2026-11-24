import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/rental_handover_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
      'booking evidence uses the reviewed revision, private bytes and a stable retry key',
      () async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test-access'});
    final old = ApiClient.client;
    ApiClient.setBaseUrl('http://localhost/api/v1');
    final seen = <String>[];
    final id = RentalHandoverService.photoId();
    Map<String, dynamic>? saved;
    final api = RentalHandoverService('a/b');
    ApiClient.client = MockClient((request) async {
      if (request.headers['Authorization'] != 'Bearer test-access') {
        throw StateError(
            'A private handover request was sent without the signed-in session.');
      }
      final path = request.url.path;
      if (!path.contains('/rent/bookings/a%2Fb/handover'))
        throw StateError('booking scope');
      if ((path.endsWith('/escalate') || path.contains('/responses/')) &&
          request.url.queryParameters['caseId'] != 'reviewed-case')
        throw StateError('Changed dispute target');
      seen.add('${request.method} $path');
      if (request.method == 'GET' && path.endsWith('/photos')) {
        return http.Response(
            jsonEncode({
              'photos': [
                {'id': id, 'bound': false}
              ]
            }),
            200);
      }
      if (request.method == 'GET') {
        final result = path.endsWith(id)
            ? {'id': id, 'data': 'AQI=', 'contentType': 'image/png'}
            : {'role': 'RENTER', 'revisions': []};
        return http.Response(jsonEncode(result), 200);
      }
      if (path.endsWith('photos') && jsonDecode(request.body)['id'] != id)
        throw StateError('changed photo id');
      if (path.endsWith('/revisions/2'))
        saved = jsonDecode(request.body) as Map<String, dynamic>;
      return http.Response('', 204);
    });
    try {
      if ((await api.read())['role'] != 'RENTER')
        throw StateError('wrong record');
      for (var i = 0; i < 2; i++) {
        await api.upload('PICKUP', id, Uint8List.fromList([1, 2]));
      }
      await api.submit('PICKUP', 2, {
        'photoIds': [id]
      });
      await api.acknowledge('PICKUP', 2);
      await api.dispute('PICKUP', 2, 'Scratch recorded before pickup');
      await api.respond('reviewed-case', id, 'I have checked the revision');
      await api.escalate(
          'reviewed-case', 'Please review the attached evidence.');
      if ((await api.photo('PICKUP', id)).length != 2 ||
          (saved?['photoIds'] as List?)?.single != id ||
          !seen.any((p) => p.endsWith('/PICKUP/revisions/2/acknowledge')) ||
          seen.length != 9) {
        throw StateError(
            'Revision, photo, or dispute does not match the reviewed booking.');
      }
      try {
        await api.upload(
            'RETURN', id, Uint8List(RentalHandoverService.maxBytes + 1));
        throw StateError('Oversized image accepted');
      } on FormatException {}
      if (seen.length != 9) throw StateError('Oversized image was transmitted');
      final drafts = await api.listPhotos('RETURN');
      if (drafts.single['id'] != id || drafts.single['bound'] != false)
        throw StateError('Draft recovery failed');
      await api.discard('RETURN', id);
      if (!seen.last.startsWith('DELETE ') ||
          !seen.last.endsWith('/RETURN/photos/$id'))
        throw StateError('Wrong draft was discarded');
    } finally {
      ApiClient.client.close();
      ApiClient.client = old;
    }
  });
}
