import 'dart:async';
import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/services/ride_update_push.dart';
import 'package:roadsync_mobile/services/ride_update_service.dart';

void check(bool b, String msg) {
  if (!b) throw StateError(msg);
}

Future<void> login(String user) async {
  final sub = base64Url
      .encode(utf8.encode(jsonEncode({'sub': user})))
      .replaceAll('=', '');
  await SecureStorage.saveTokens(accessToken: 'test.$sub.test');
}

class FakePush implements RidePushDevice {
  @override
  bool supported = true;
  bool allowed = true;
  int asks = 0, starts = 0, stops = 0;
  final tokens = StreamController<String>.broadcast(sync: true);
  final taps = StreamController<Map<String, dynamic>>.broadcast(sync: true);
  final notices = StreamController<Map<String, dynamic>>.broadcast(sync: true);
  @override
  Future<void> initialize() async {
    starts++;
  }

  @override
  Future<bool> permitted({required bool ask}) async {
    if (ask) asks++;
    return allowed;
  }

  @override
  Future<String?> token() async => 'tokenforfixture12345678';
  @override
  Future<void> stop() async {
    stops++;
  }

  @override
  Stream<String> get rotations => tokens.stream;
  @override
  Stream<Map<String, dynamic>> get opened => taps.stream;
  @override
  Stream<Map<String, dynamic>> get foreground => notices.stream;
  @override
  Future<Map<String, dynamic>?> initial() async => null;
  Future<void> dispose() async {
    await tokens.close();
    await taps.close();
    await notices.close();
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
      'plan feed distinguishes old and new, restricts pending roster, and retries a reminder with the same key',
      () async {
    FlutterSecureStorage.setMockInitialValues({});
    await login('leader');
    var fail = true, acked = false, cancelled = false;
    final keys = <String>[];
    final history = <String>[];
    Map feed() => {
          'can_manage': true,
          'has_more': false,
          'updates': [
            {
              'version': 2,
              'kind': cancelled ? 'CANCELLED' : 'PLAN_CHANGED',
              'created_at': '2026-11-21T06:00:00Z',
              'needs_ack': !acked,
              'acknowledged': acked,
              'changes': [
                {
                  'field': 'MEETING_POINT',
                  'before': 'Gate A',
                  'after': 'Gate B'
                }
              ]
            }
          ],
          'recipients': [
            {
              'user_id': 'rider',
              'acknowledged_at': acked ? '2026-11-21T07:00:00Z' : null
            }
          ]
        };
    ApiClient.client = MockClient((r) async {
      history.add('${r.method} ${r.url.path}');
      if (r.url.path.endsWith('/remind')) {
        keys.add(jsonDecode(r.body)['request_id']);
        if (fail) {
          fail = false;
          throw http.ClientException('lost reply');
        }
      }
      if (r.url.path.endsWith('/ack')) acked = true;
      if (r.url.path.endsWith('/cancel')) {
        check(jsonDecode(r.body)['reason'] == 'Flooding',
            'trim cancellation reason');
        cancelled = true;
      }
      return http.Response(jsonEncode(feed()), 200);
    });
    final api = RideUpdates('ride');
    final original = await api.get();
    check(
        original.latest!.needsAck &&
            original.outstanding == 1 &&
            original.latest!.changes.first.before == 'Gate A' &&
            original.latest!.changes.first.after == 'Gate B',
        'read before/after and pending recipient');
    check(history.every((s) => s.startsWith('GET')),
        'reading never acknowledges');
    try {
      await api.remind(2);
    } catch (_) {}
    await api.remind(2);
    check(keys.length == 2 && keys.toSet().length == 1, 'retry idempotent');
    check((await api.ack(2)).outstanding == 0, 'ack uses reviewed version');
    check((await api.cancel(' Flooding ')).latest!.cancelled,
        'cancellation distinct from ordinary change');
    check(
        RideUpdateFeed.fromJson({...feed(), 'can_manage': false})
            .recipients
            .isEmpty,
        'participant UI discards leader-only roster');
  });
  test(
      'push requires explicit permission, binds exact installation, rotates and disables safely across accounts',
      () async {
    FlutterSecureStorage.setMockInitialValues({});
    await login('rider');
    final device = FakePush(), client = RideUpdatePush(device);
    var available = false;
    final puts = <String>[], requests = <http.Request>[];
    final rotated = Completer<void>();
    ApiClient.client = MockClient((r) async {
      requests.add(r);
      if (r.url.path.endsWith('/config'))
        return http.Response(jsonEncode({'available': available}), 200);
      if (r.method == 'PUT') {
        puts.add(jsonDecode(r.body)['token']);
        if (puts.last == 'rotated-fixture-token' && !rotated.isCompleted)
          rotated.complete();
      }
      return http.Response('', 204);
    });
    final events = <String>[];
    await client.attach((id, opened) => events.add('$id $opened'));
    check(device.starts == 0 && device.asks == 0 && requests.isEmpty,
        'new sign-in never initializes FCM or asks permission');
    try {
      await client.enable();
    } catch (_) {}
    check(device.asks == 0 && puts.isEmpty,
        'provider absent leaves normal app available');
    available = true;
    device.allowed = false;
    try {
      await client.enable();
    } catch (_) {}
    check(!(await client.enabled()) && puts.isEmpty,
        'denied prompt never binds token');
    device.allowed = true;
    await client.enable();
    check(await client.enabled() && puts.length == 1, 'explicit grant bound');
    final id = 'f65d4e9e-b4cc-406a-b1ff-d35126b5f037';
    final notification = {
      'ride_id': id,
      'version': '3',
      'message_id': 'fixture-1'
    };
    device.taps.add(notification);
    device.taps.add(notification);
    device.notices.add(notification);
    device.notices.add(notification);
    device.taps.add({'ride_id': 'https://untrusted.example', 'version': 1});
    check(events.join(',') == '$id true,$id false',
        'tap/foreground routed only for valid ride IDs');
    device.tokens.add('rotated-fixture-token');
    await rotated.future;
    check(
        requests
                .where((r) => r.method == 'PUT')
                .map((r) => r.url.path)
                .toSet()
                .length ==
            1,
        'rotation updates original installation');
    await login('other');
    device.taps.add({'ride_id': id, 'version': '6'});
    await client.attach((id, opened) => events.add('wrong account'));
    check(events.length == 2 && !(await client.enabled()) && device.stops > 0,
        'account transition clears old local binding');
    await client.enable();
    check(await client.disable() && !(await client.enabled()),
        'explicit opt-out detaches and unregisters');
    check(
        requests.where((r) => r.method == 'DELETE').isNotEmpty &&
            !requests.any((r) => r.url.path.endsWith('/ack')),
        'push does not acknowledge changes');
    client.detach();
    await device.dispose();
  });
}
