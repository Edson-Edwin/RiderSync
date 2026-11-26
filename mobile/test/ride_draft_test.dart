import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/services/ride_draft_service.dart';

void check(bool condition, String message) {
  if (!condition) throw StateError(message);
}

Future<void> account(String sub) async {
  final encoded = base64Url
      .encode(utf8.encode(jsonEncode({'sub': sub})))
      .replaceAll('=', '');
  await SecureStorage.saveTokens(accessToken: 'fixture.$encoded.test');
}

class DraftServer {
  int revision = 0, posts = 0;
  bool offline = false, loseSave = false, losePublish = false;
  Map<String, dynamic>? draft;
  final receipts = <String, Map<String, dynamic>>{};
  final postedKeys = <String>[];
  http.Response json(Object value) => http.Response(jsonEncode(value), 200);
  Future<http.Response> call(http.Request req) async {
    if (offline) throw http.ClientException('offline');
    final url = req.url;
    if (url.path.endsWith('/me/draft')) {
      if (req.method == 'GET')
        return json({'revision': revision, 'draft': draft, 'updated_at': null});
      final body = req.body.isEmpty ? {} : jsonDecode(req.body);
      final expected = req.method == 'DELETE'
          ? int.parse(url.queryParameters['expected_revision']!)
          : body['expected_revision'];
      if (expected != revision)
        return http.Response('{"message":"conflict"}', 409);
      revision++;
      draft = req.method == 'DELETE' ? null : body['draft'];
      if (loseSave) {
        loseSave = false;
        throw http.ClientException('lost saved reply');
      }
      return json({'revision': revision, 'draft': draft, 'updated_at': null});
    }
    if (req.method == 'POST' && url.path.endsWith('/rides')) {
      final key = url.queryParameters['draft_request_id']!;
      expect(req.headers['Idempotency-Key'], key);
      postedKeys.add(key);
      if (receipts.containsKey(key)) return json(receipts[key]!);
      if (int.parse(url.queryParameters['draft_revision']!) != revision ||
          draft == null) return http.Response('', 409);
      final result = {
        'id': 'ride-1',
        'title': jsonDecode(req.body)['title'],
        'waypoints': []
      };
      receipts[key] = result;
      posts++;
      revision++;
      draft = null;
      if (losePublish) {
        losePublish = false;
        throw http.ClientException('lost published reply');
      }
      return json(result);
    }
    throw StateError(req.url.toString());
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('reopening waits for pending device edits and syncs the newest draft',
      () async {
    FlutterSecureStorage.setMockInitialValues({});
    await account('queued-edits');
    final server = DraftServer();
    ApiClient.client = MockClient(server.call);
    addTearDown(() => ApiClient.client.close());
    final first = RideDraftService(() {});
    addTearDown(first.leave);
    await first.open();
    first.edit({...emptyRideDraft(), 'title': 'Breakfast ride'});
    first.edit({...emptyRideDraft(), 'title': 'Coastal breakfast ride'});
    expect(server.draft, isNull);

    final reopened = RideDraftService(() {});
    await reopened.open();
    expect(reopened.draft?['title'], 'Coastal breakfast ride');
    expect(server.draft, reopened.draft);
    expect(server.revision, 1);
    expect(reopened.dirty, isFalse);
  });

  test(
      'autosave recovers incomplete stops and web fields, handles lost saves and explicit conflicts',
      () async {
    FlutterSecureStorage.setMockInitialValues({});
    await account('planner');
    final server = DraftServer();
    ApiClient.client = MockClient(server.call);
    final editor = RideDraftService(() {});
    await editor.open();
    final partial = {
      ...emptyRideDraft(),
      'title': 'Sunday',
      'departure_date': '2027-01-03',
      'departure_time': '',
      'cover_upload_pending': true,
      'step': 2,
      'send_invites': true,
      'briefing': {'participant_cap': '1x'},
      'waypoints': [
        {
          'id': 'a',
          'name': 'Kochi',
          'latitude': 9.9,
          'longitude': 76.2,
          'stop_plan': {}
        },
        {
          'id': 'b',
          'name': 'par',
          'latitude': null,
          'longitude': null,
          'stop_plan': {'dwell_minutes': '1x'}
        }
      ]
    };
    editor.edit(partial);
    server.loseSave = true;
    await editor.flush();
    check(editor.dirty && server.revision == 1,
        'lost write reply must not claim sync');
    final recovered = RideDraftService(() {});
    await recovered.open();
    check(
        !recovered.dirty &&
            !recovered.conflict &&
            sameDraftValue(recovered.draft, partial),
        'recover accepted exact draft including partial row');
    try {
      await recovered.publish({'title': 'Sunday'});
    } catch (_) {}
    check(server.posts == 0 && recovered.pendingPublish == null,
        'incomplete cover stays unpublished');
    server.draft = {...partial, 'title': 'Updated on web'};
    server.revision++;
    recovered.edit({...partial, 'title': 'Updated on phone'});
    await recovered.flush();
    check(recovered.conflict && server.draft!['title'] == 'Updated on web',
        'conflict never replaces web copy');
    server.revision++;
    server.draft = {...partial, 'title': 'Later edit'};
    await recovered.reconcile(usePhone: true);
    check(recovered.conflict && server.draft!['title'] == 'Later edit',
        'changed revision requires another explicit decision');
    await recovered.reconcile(usePhone: true);
    check(!recovered.conflict && server.draft!['title'] == 'Updated on phone',
        'chosen version written with acknowledged revision');
    server.offline = true;
    await recovered.discard();
    check(recovered.deleting && recovered.draft == null,
        'offline discard clears device copy and leaves a pending removal');
    server.offline = false;
    final reopened = RideDraftService(() {});
    await reopened.open();
    check(!reopened.deleting && server.draft == null,
        'pending discard completes after reconnect');
  });
  test(
      'account separation and explicit recovery after a lost publication response',
      () async {
    FlutterSecureStorage.setMockInitialValues({});
    final aliceServer = DraftServer(), bobServer = DraftServer();
    ApiClient.client = MockClient(aliceServer.call);
    await account('alice');
    final first = RideDraftService(() {});
    await first.open();
    first.edit({...emptyRideDraft(), 'title': 'My private draft'});
    await first.flush();
    aliceServer.losePublish = true;
    try {
      await first.publish({'title': 'My private draft'});
    } catch (_) {}
    check(first.pendingPublish != null && aliceServer.posts == 1,
        'unknown publish must retain its receipt key');
    // A direct switch keeps each account's pending intent isolated. Explicit
    // logout clears private offline data (covered by offline_ride_pack_test).
    await account('bob');
    ApiClient.client = MockClient(bobServer.call);
    final other = RideDraftService(() {});
    await other.open();
    check(other.draft == null && other.pendingPublish == null,
        'second account cannot inherit first drafts or outbox');
    await account('alice');
    ApiClient.client = MockClient(aliceServer.call);
    final again = RideDraftService(() {});
    await again.open();
    check(again.pendingPublish != null && aliceServer.postedKeys.length == 1,
        'sign-in recovery never automatically posts a ride');
    final ride = await again.publish({});
    check(
        ride.id == 'ride-1' &&
            aliceServer.posts == 1 &&
            aliceServer.postedKeys.toSet().length == 1,
        'retry retrieves exactly the original ride');
    check(again.draft == null && again.pendingPublish == null,
        'confirmed publication clears device draft');
  });
  test(
      'a duplicate starts private and omits personal data, old dates and free text',
      () {
    final ride = RideModel(
        id: 'old',
        creatorId: 'owner',
        title: 'Coast',
        description: 'Private phone',
        date: DateTime.utc(2026),
        secretCode: 'secret',
        briefing: {
          'estimated_return_at': 'old',
          'required_gear': 'private'
        },
        waypoints: [
          WaypointModel(
              order: 0,
              name: 'Start',
              latitude: 10,
              longitude: 76,
              stopPlan: {
                'kind': 'REST',
                'dwell_minutes': 5,
                'facilities': 'door code'
              })
        ]);
    final result = copyRideTemplate(ride);
    check(
        result['privacy'] == 'PRIVATE' &&
            result['departure_mode'] == 'SCHEDULED' &&
            result['departure_date'] == '' &&
            result['waypoints'][0]['stop_plan']['kind'] == 'REST',
        'safe route values retained');
    check(
        !jsonEncode(result).contains('door code') &&
            !jsonEncode(result).contains('secret') &&
            result['description'] == '' &&
            result['send_invites'] == false,
        'private fields omitted');
  });
}
