import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/errors/exceptions.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/event_operations_service.dart';

void check(bool value, String reason) {
  if (!value) throw StateError(reason);
}

void signIn(String id) {
  final payload = base64Url
      .encode(utf8.encode(jsonEncode({'sub': id})))
      .replaceAll('=', '');
  FlutterSecureStorage.setMockInitialValues(
      {'access_token': 'head.$payload.sig'});
  ApiClient.setBaseUrl('http://localhost/api/v1');
}

http.Response ok(dynamic data) => http.Response(jsonEncode(data), 200);
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const a = '3f2b2670-4801-49c1-8cd6-8bc596c56e18',
      b = 'bf383188-6242-45bc-8f59-f70a9e520aa8';
  test(
      'staff acceptance echoes only the role reviewed, guest actions avoid already admitted riders',
      () async {
    signIn('crew');
    final requests = <http.Request>[];
    ApiClient.client = MockClient((r) async {
      requests.add(r);
      if (r.url.path.endsWith('/me/staff'))
        return ok({
          'events': [
            {
              'event_id': 'private',
              'role': 'COHOST',
              'accepted': false,
              'title': 'Kochi'
            }
          ]
        });
      if (r.url.path.endsWith('/ops/me'))
        return ok({'role': 'INVITED', 'invited_role': 'CHECK_IN'});
      return http.Response('', 204);
    });
    final api = EventOps('private');
    check((await EventOps.assignments(0)).rows.single['event_id'] == 'private',
        'private invitation reachable');
    final access = await api.access();
    check(!access.role.admits && access.offered == 'CHECK_IN',
        'role change is visible before acceptance');
    await api.accept(access.offered!);
    check(jsonDecode(requests.last.body)['role'] == 'CHECK_IN',
        'accept reviewed role explicitly');
    check(
        EventStaffRole.checkIn.admits &&
            !EventStaffRole.checkIn.managesGuests &&
            EventStaffRole.cohost.managesGuests,
        'least privilege');
    final checked = EventGuest.fromJson(
        {'user_id': a, 'status': 'GOING', 'checked_in': true});
    check(
        !checked.canApprove && !checked.canCancel, 'admitted guests protected');
  });
  test(
      'late staff and invitation pages remain manageable independently of guest pagination',
      () async {
    signIn('owner');
    final paths = <String>[];
    ApiClient.client = MockClient((r) async {
      paths.add(r.url.toString());
      if (r.method == 'DELETE') return http.Response('', 204);
      final first = r.url.queryParameters['page'] == '0';
      if (r.url.path.endsWith('/me/staff'))
        return ok({
          'has_more': first,
          'events': [
            {
              'event_id': first ? 'early' : 'late',
              'title': 'Riding school',
              'accepted': false,
              'role': 'CHECK_IN'
            }
          ]
        });
      return ok({
        'has_more': first,
        'staff': [
          {'user_id': first ? a : b, 'role': 'CHECK_IN', 'accepted': true}
        ]
      });
    });
    final api = EventOps('event');
    check(
        (await EventOps.assignments(0)).hasMore &&
            (await EventOps.assignments(1)).rows.single['event_id'] == 'late',
        'late assignment reachable');
    check((await api.staff(0)).hasMore, 'first staff page has more');
    final last = await api.staff(1);
    check(!last.hasMore && last.rows.single['user_id'] == b, 'later staff row');
    await api.revoke(last.rows.single['user_id']);
    check(paths.last.endsWith('/staff/$b'), 'revoke page two staff member');
  });
  test(
      'lost admission response retries the exact attempt across a reopened door; no second guest goes through meanwhile',
      () async {
    signIn('volunteer');
    final sent = <Map>[];
    ApiClient.client = MockClient((r) async {
      check(r.url.path.endsWith('/event/ops/check-in'),
          'only use the selected event');
      sent.add(jsonDecode(r.body));
      if (sent.length == 1) throw http.ClientException('lost connection');
      return ok({'status': sent.length == 2 ? 'ADMITTED' : 'ALREADY_ADMITTED'});
    });
    final api = EventOps('event');
    try {
      await EventCheckIn(api).check('RS1-$a');
      throw StateError('admitted offline');
    } on NetworkException {}
    final reopened = EventCheckIn(api);
    final held = await reopened.restore();
    check(held?.code == 'RS1-$a', 'restore uncertain guest');
    try {
      await reopened.check('RS1-$b');
      throw StateError('different guest admitted');
    } on FormatException {}
    check(await reopened.check('RS1-$a') == 'ADMITTED',
        'confirmed replay received');
    check(sent[0]['attempt_id'] == sent[1]['attempt_id'] && sent.length == 2,
        'same attempt survives disconnect');
    check(
        await reopened.restore() == null, 'remove receipt after confirmation');
    check(
        await reopened.check('RS1-$a') == 'ALREADY_ADMITTED' &&
            sent[2]['attempt_id'] != sent[0]['attempt_id'],
        'separate check displays duplicate');
    try {
      await reopened.check(a);
      throw StateError('invalid paid code submitted');
    } on FormatException {}
    check(sent.length == 3, 'unsupported code stays local');
  });
  test(
      'rejected attempts clear the outbox, including staff revocation, and unrecognized success is never admission',
      () async {
    signIn('volunteer');
    var status = 200;
    ApiClient.client = MockClient((r) async => status == 200
        ? ok({'status': 'UNKNOWN'})
        : http.Response('{}', status));
    final door = EventCheckIn(EventOps('event'));
    try {
      await door.check('RS1-$a');
      throw StateError('invalid admission accepted');
    } on FormatException {}
    check(
        await door.restore() != null, 'unconfirmed response remains resumable');
    status = 403;
    try {
      await door.check('RS1-$a');
      throw StateError('revoked staff admitted guest');
    } on ServerException {}
    check(await door.restore() == null, 'revoked staff loses saved pass');
  });
  test(
      'export is paginated, cancels after revocation and includes precisely the minimal columns',
      () async {
    signIn('owner');
    final pages = <String>[];
    ApiClient.client = MockClient((r) async {
      check(r.url.path.endsWith('/ops/export'), 'only export-authorized route');
      final page = r.url.queryParameters['page']!;
      pages.add(page);
      return ok({
        'guests': [
          {
            'guest_ref': page == '0' ? 'G-1234-5678-90AB' : 'G-2345-6789-0ABC',
            'status': 'GOING',
            'checked_in': page == '1',
            'email': 'secret',
            'code': 'secret'
          }
        ],
        'has_more': page == '0'
      });
    });
    final api = EventOps('e');
    final csv = await api.exportCsv(stillAuthorized: () => true);
    check(
        csv == 'guest_ref,status,checked_in\r\nG-1234-5678-90AB,GOING,false\r\nG-2345-6789-0ABC,GOING,true\r\n' &&
            pages.join(',') == '0,1',
        'minimal CSV');
    pages.clear();
    try {
      await api.exportCsv(stillAuthorized: () => pages.isEmpty);
      throw StateError('partial export leaked');
    } on UnauthorizedException {}
    check(pages.length == 1, 'stopped before reading another page');
  });
}
