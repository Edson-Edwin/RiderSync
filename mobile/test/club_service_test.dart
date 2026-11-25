import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/club_service.dart';

void check(bool value, String reason) {
  if (!value) throw StateError(reason);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const club = {
    'id': 'c',
    'name': 'Coastal Riders',
    'my_status': 'ACCEPTED',
    'my_role': 'OWNER'
  };
  final members = [
    {
      'user_id': 'me',
      'display_name': 'Owner',
      'role': 'OWNER',
      'status': 'ACCEPTED'
    },
    {
      'user_id': 'o',
      'display_name': 'Organizer',
      'role': 'ORGANIZER',
      'status': 'ACCEPTED'
    },
    {
      'user_id': 'm',
      'display_name': 'Member',
      'role': 'MEMBER',
      'status': 'ACCEPTED'
    },
    {
      'user_id': 'p',
      'display_name': 'Pending',
      'role': 'MEMBER',
      'status': 'REQUESTED'
    },
    {
      'user_id': 'i',
      'display_name': 'Invited',
      'role': 'MEMBER',
      'status': 'INVITED'
    }
  ];
  test(
      'private roster is scoped to current membership and actions follow club roles',
      () {
    final owner =
        ClubWorkspace.fromJson({...club, 'members': members, 'notices': []});
    check(owner.memberActions(owner.members.first, 'me').isEmpty,
        'never moderate oneself');
    check(
        owner.memberActions(owner.members[1], 'me').contains('demote') &&
            owner.memberActions(owner.members[2], 'me').contains('transfer'),
        'owner can organize leadership');
    check(owner.memberActions(owner.members[4], 'me').single == 'remove',
        'withdraw pending invite');
    final organizer = ClubWorkspace.fromJson(
        {...club, 'my_role': 'ORGANIZER', 'members': members, 'notices': []});
    check(
        organizer.memberActions(organizer.members.first, 'o').isEmpty &&
            organizer.memberActions(organizer.members[1], 'o').isEmpty,
        'organizer cannot moderate owner or peer');
    check(
        organizer.memberActions(organizer.members[3], 'o').join(',') ==
            'approve,reject',
        'organizer moderates requests');
    final offered = ClubWorkspace.fromJson({
      ...club,
      'my_role': 'MEMBER',
      'members': members,
      'my_ownership_offer': true,
      'transfer_pending': true,
      'transfer_offered_to': 'm'
    });
    check(
        offered.ownOffer &&
            !offered.pendingOffer &&
            offered.offeredTo == null &&
            !offered.manager,
        'offer confers no immediate organizer or owner authority');
    final pending = ClubWorkspace.fromJson({
      ...club,
      'members': members,
      'transfer_pending': true,
      'transfer_offered_to': 'm'
    });
    check(
        pending.pendingOffer &&
            !pending
                .memberActions(pending.members[2], 'me')
                .contains('transfer') &&
            pending
                .memberActions(pending.members[1], 'me')
                .contains('transfer'),
        'owner can replace an outstanding offer');
    final regular = ClubWorkspace.fromJson(
        {...club, 'my_role': 'MEMBER', 'members': members, 'notices': []});
    check(regular.members.length == 3 && !regular.manager,
        'regular member cannot see pending applications');
    final delegate = ClubWorkspace.fromJson({
      ...club,
      'my_role': 'MEMBER',
      'my_duties': ['MEMBERSHIP'],
      'members': members
    });
    expect(delegate.members.map((m) => m.status), isNot(contains('INVITED')));
    expect(delegate.memberActions(delegate.members.last, 'm'),
        ['approve', 'reject']);
    expect(delegate.memberActions(delegate.members.first, 'm'), isEmpty);
    for (final status in ['NONE', 'REQUESTED', 'INVITED', 'REMOVED']) {
      final outsider = ClubWorkspace.fromJson({
        ...club,
        'my_status': status,
        'members': members,
        'notices': [
          {'id': 1, 'message': 'private', 'created_at': '2027-01-01T00:00:00Z'}
        ]
      });
      check(
          !outsider.manager &&
              outsider.members.isEmpty &&
              outsider.notices.isEmpty,
          'outsider sees name only');
    }
  });
  test(
      'public discovery omits credentials; account moderation, notices and invitations use separate routes',
      () async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'fixture'});
    final calls = <http.Request>[];
    ApiClient.client = MockClient((r) async {
      calls.add(r);
      return http.Response(
          jsonEncode(r.method == 'GET'
              ? {
                  'clubs': [club],
                  'has_more': false
                }
              : {
                  ...club,
                  'members': members,
                  'notices': [],
                  'notification_frequency': 'DAILY'
                }),
          200);
    });
    final page = await Clubs.list(
        mine: false, page: 2, query: 'Coast & Hills', guest: true);
    check(page.items.single.name == 'Coastal Riders' && !page.hasMore,
        'directory parses independently');
    check(
        !calls.first.headers.containsKey('authorization') &&
            calls.first.url.queryParameters['q'] == 'Coast & Hills' &&
            calls.first.url.queryParameters['page'] == '2',
        'public request never sends auth token');
    try {
      await Clubs.list(mine: true, guest: true);
      throw StateError('guest access unexpectedly allowed');
    } on FormatException {}
    final c = Clubs('c');
    await c.invite(' Rider+Club@Example.in ');
    await c.membership('accept');
    await c.moderate('p', 'approve');
    await c.preference('DAILY');
    await c.membership('dissolve');
    check(
        jsonDecode(calls[1].body)['email'] == 'Rider+Club@Example.in' &&
            calls[1].headers['authorization'] == 'Bearer fixture',
        'exact email and authenticated invitation');
    check(
        calls[2].url.path.endsWith('/membership/accept') &&
            calls[3].url.path.endsWith('/members/p/approve') &&
            calls[4].method == 'PUT' &&
            jsonDecode(calls[4].body)['frequency'] == 'DAILY',
        'role, admission, preferences');
    check(calls[5].url.path.endsWith('/membership/dissolve'),
        'dissolve distinct from ordinary leave');
    await c.moderate('m', 'transfer');
    await c.membership('decline-transfer');
    await c.membership('accept-transfer');
    await c.membership('cancel-transfer');
    check(
        calls[6].url.path.endsWith('/members/m/transfer') &&
            calls[7].url.path.endsWith('/membership/decline-transfer') &&
            calls[8].url.path.endsWith('/membership/accept-transfer') &&
            calls[9].url.path.endsWith('/membership/cancel-transfer'),
        'distinct owner and recipient decisions');
    check(
        !calls.any((r) =>
            r.url.path.contains('/participants') ||
            r.url.path.contains('/join-by-code')),
        'club writes never mutate a ride roster');
  });
  test(
      'weekly series time, stable retry key, occurrence exceptions and read-only draft copy',
      () async {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'fixture'});
    final first = DateTime(2027, 2, 7, 8, 30);
    final calls = <http.Request>[];
    final raw = {
      'id': 's',
      'title': 'Sunday ride',
      'occurrences': [
        {
          'id': 'o',
          'number': 1,
          'scheduled_at': first.toUtc().toIso8601String(),
          'revision': 3,
          'status': 'PLANNED'
        }
      ]
    };
    final copy = {
      'title': 'Sunday ride',
      'description': 'old private phone',
      'briefing': {'required_gear': 'gate code'},
      'privacy': 'PRIVATE',
      'scheduled_at': first.toUtc().toIso8601String(),
      'waypoints': [
        {
          'id': 'p',
          'name': 'Meeting point',
          'latitude': 12.9,
          'longitude': 77.6
        }
      ]
    };
    ApiClient.client = MockClient((r) async {
      calls.add(r);
      return http.Response(
          jsonEncode(r.url.path.endsWith('/draft')
              ? {'draft': copy}
              : r.method == 'GET'
                  ? [raw]
                  : raw),
          200);
    });
    final api = Clubs('c');
    final series = (await api.series(before: 'cursor')).single,
        slot = series.dates.single;
    await api.schedule('source', first, 4, 'same-request');
    await api.schedule('source', first, 4, 'same-request');
    check(calls[0].url.queryParameters['before'] == 'cursor',
        'cursor for older series');
    final sent = jsonDecode(calls[1].body);
    check(
        sent['source_ride_id'] == 'source' &&
            sent['weeks'] == 4 &&
            sent['request_id'] == jsonDecode(calls[2].body)['request_id'] &&
            DateTime.parse(sent['first_departure']).isAtSameMomentAs(first),
        'preserve reviewed instant and idempotency key');
    await api.exception(series, slot, status: 'SKIPPED');
    check(
        calls[3].method == 'PATCH' &&
            jsonDecode(calls[3].body)['expected_revision'] == 3 &&
            !jsonDecode(calls[3].body).containsKey('scheduled_at'),
        'skip only the reviewed occurrence');
    final draft = await api.draft(series, slot);
    check(
        calls.last.method == 'GET' &&
            calls.last.url.queryParameters['expected_revision'] == '3',
        'copy fetch is read-only and versioned');
    check(
        draft['privacy'] == 'PRIVATE' &&
            draft['send_invites'] == false &&
            draft['departure_time'] == '08:30' &&
            draft['departure_date'] == '2027-02-07' &&
            draft['waypoints'][0]['name'] == 'Meeting point',
        'private draft retains local schedule and reviewed route');
    check(
        draft['description'] == '' && !jsonEncode(draft).contains('gate code'),
        'historical private notes are excluded from every copy');
    final skipped = ClubOccurrence.fromJson(
        {...((raw['occurrences'] as List).first as Map), 'status': 'SKIPPED'});
    try {
      await api.draft(series, skipped);
      throw StateError('skipped date was copied');
    } on FormatException {}
    check(calls.length == 5,
        'skipped date makes no request and no ride is published');
  });
}
