import '../core/network/api_client.dart';
import '../models/ride_model.dart';
import 'ride_draft_service.dart';

const clubRoles = {
  'OWNER': 'Owner',
  'ORGANIZER': 'Organizer',
  'MEMBER': 'Member'
};
const clubStatuses = {
  'NONE': 'Open for requests',
  'INVITED': 'Invited',
  'REQUESTED': 'Awaiting approval',
  'ACCEPTED': 'Joined',
  'REMOVED': 'Membership removed'
};
const clubFrequencies = {
  'ALL': 'All updates',
  'DAILY': 'Daily summary',
  'MUTED': 'Muted'
};

class ClubSummary {
  final String id, name, status;
  final String? role;
  ClubSummary.fromJson(Map raw)
      : id = raw['id'] as String,
        name = raw['name'] as String,
        status = raw['my_status'] ?? 'NONE',
        role = raw['my_role'];
  bool get accepted => status == 'ACCEPTED';
  bool get manager => accepted && (role == 'OWNER' || role == 'ORGANIZER');
}

class ClubPage {
  final List<ClubSummary> items;
  final bool hasMore;
  ClubPage.fromJson(Map raw)
      : items = [for (final c in raw['clubs'] as List) ClubSummary.fromJson(c)],
        hasMore = raw['has_more'] == true;
}

class ClubMember {
  final String id, name, role, status;
  ClubMember.fromJson(Map raw)
      : id = raw['user_id'] as String,
        name = raw['display_name'] ?? 'Rider',
        role = raw['role'] ?? 'MEMBER',
        status = raw['status'] as String;
}

class ClubNotice {
  final String id, message;
  final DateTime at;
  ClubNotice.fromJson(Map raw)
      : id = raw['id'].toString(),
        message = raw['message'] as String,
        at = DateTime.parse(raw['created_at']);
}

class ClubWorkspace extends ClubSummary {
  late final bool reviewsMembership;
  late final List<ClubMember> members;
  late final List<ClubNotice> notices;
  final String? frequency;
  late final bool ownOffer, pendingOffer;
  late final String? offeredTo;
  ClubWorkspace.fromJson(Map raw)
      : frequency = raw['notification_frequency'],
        super.fromJson(raw) {
    reviewsMembership = accepted &&
        (manager || (raw['my_duties'] as List? ?? []).contains('MEMBERSHIP'));
    ownOffer = accepted && raw['my_ownership_offer'] == true;
    pendingOffer =
        accepted && role == 'OWNER' && raw['transfer_pending'] == true;
    offeredTo = pendingOffer ? raw['transfer_offered_to'] as String? : null;
    members = [
      if (accepted)
        for (final m in raw['members'] as List? ?? [])
          if (manager ||
              m['status'] == 'ACCEPTED' ||
              (reviewsMembership && m['status'] == 'REQUESTED'))
            ClubMember.fromJson(m)
    ];
    notices = [
      if (accepted)
        for (final n in raw['notices'] as List? ?? []) ClubNotice.fromJson(n)
    ];
  }
  List<String> memberActions(ClubMember target, String? self) {
    if (!reviewsMembership ||
        self == null ||
        target.id == self ||
        target.role == 'OWNER') return [];
    if (!manager && (target.status != 'REQUESTED' || target.role != 'MEMBER'))
      return [];
    if (role == 'ORGANIZER' && target.role != 'MEMBER') return [];
    return switch (target.status) {
      'REQUESTED' => ['approve', 'reject'],
      'INVITED' => ['remove'],
      'ACCEPTED' => [
          if (role == 'OWNER') ...[
            (target.role == 'ORGANIZER' ? 'demote' : 'promote'),
            if (!pendingOffer || target.id != offeredTo) 'transfer'
          ],
          'remove'
        ],
      _ => []
    };
  }
}

class ClubOccurrence {
  final String id, status;
  final int number, revision;
  final DateTime departure;
  ClubOccurrence.fromJson(Map raw)
      : id = raw['id'] as String,
        status = raw['status'] as String,
        number = raw['number'] as int,
        revision = raw['revision'] as int,
        departure = DateTime.parse(raw['scheduled_at']).toUtc();
}

class ClubSeries {
  final String id, title;
  final List<ClubOccurrence> dates;
  ClubSeries.fromJson(Map raw)
      : id = raw['id'] as String,
        title = raw['title'] as String,
        dates = [
          for (final item in raw['occurrences'] as List)
            ClubOccurrence.fromJson(item)
        ];
}

class Clubs {
  static const base = '/rides/clubs';
  static Future<ClubPage> list(
      {required bool mine,
      String query = '',
      int page = 0,
      bool guest = false}) async {
    if (guest && mine)
      throw const FormatException('Sign in to see your clubs.');
    final params = Uri(queryParameters: {
      'page': '$page',
      if (!mine && query.trim().isNotEmpty) 'q': query.trim()
    }).query;
    return ClubPage.fromJson(await ApiClient.get(
        '$base${mine ? '/me' : ''}?$params',
        requiresAuth: !guest));
  }

  static Future<ClubWorkspace> create(String name, String requestId) async {
    final clean = name.trim();
    if (clean.length < 2 || clean.length > 80)
      throw const FormatException('Choose a club name with 2–80 characters.');
    return ClubWorkspace.fromJson(await ApiClient.post(base,
        body: {'name': clean, 'request_id': requestId}));
  }

  final String id;
  Clubs(this.id);
  String get path => '$base/${Uri.encodeComponent(id)}';
  Future<ClubWorkspace> read() async =>
      ClubWorkspace.fromJson(await ApiClient.get(path));
  Future<ClubWorkspace> membership(String action) async =>
      ClubWorkspace.fromJson(await ApiClient.post(
          '$path/membership/${Uri.encodeComponent(action)}'));
  Future<ClubWorkspace> invite(String email) async {
    final value = email.trim();
    if (value.length > 254 ||
        !RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(value))
      throw const FormatException('Enter the rider’s account email address.');
    return ClubWorkspace.fromJson(
        await ApiClient.post('$path/invites', body: {'email': value}));
  }

  Future<ClubWorkspace> moderate(String user, String action) async =>
      ClubWorkspace.fromJson(await ApiClient.post(
          '$path/members/${Uri.encodeComponent(user)}/${Uri.encodeComponent(action)}'));
  Future<ClubWorkspace> preference(String frequency) async =>
      ClubWorkspace.fromJson(await ApiClient.put('$path/preferences',
          body: {'frequency': frequency}));
  Future<List<ClubSeries>> series({String? before}) async {
    final cursor =
        before == null ? '' : '?before=${Uri.encodeQueryComponent(before)}';
    return [
      for (final s in await ApiClient.get('$path/series$cursor') as List)
        ClubSeries.fromJson(s)
    ];
  }

  Future<ClubSeries> schedule(
      String source, DateTime first, int weeks, String key) async {
    if (weeks < 1 || weeks > 12)
      throw const FormatException('Choose 1–12 weekly occurrences.');
    // Send the selected device time with its offset. The server schedules the series in Asia/Kolkata.
    final local = first.toLocal(), offset = first.toLocal().timeZoneOffset;
    final hours = offset.inHours.abs().toString().padLeft(2, '0'),
        minutes = (offset.inMinutes.abs() % 60).toString().padLeft(2, '0');
    final departure =
        '${local.toIso8601String()}${offset.isNegative ? '-' : '+'}$hours:$minutes';
    return ClubSeries.fromJson(await ApiClient.post('$path/series', body: {
      'request_id': key,
      'source_ride_id': source,
      'first_departure': departure,
      'weeks': weeks
    }));
  }

  String _occurrence(ClubSeries series, ClubOccurrence date) =>
      '$path/series/${Uri.encodeComponent(series.id)}/occurrences/${Uri.encodeComponent(date.id)}';
  Future<ClubSeries> exception(ClubSeries series, ClubOccurrence current,
          {required String status, DateTime? rescheduled}) async =>
      ClubSeries.fromJson(
          await ApiClient.patch(_occurrence(series, current), body: {
        'expected_revision': current.revision,
        'status': status,
        if (rescheduled != null)
          'scheduled_at': rescheduled.toUtc().toIso8601String()
      }));
  Future<Map<String, dynamic>> draft(
      ClubSeries series, ClubOccurrence date) async {
    if (date.status != 'PLANNED')
      throw const FormatException(
          'Restore the skipped date before copying it.');
    final raw = await ApiClient.get(
        '${_occurrence(series, date)}/draft?expected_revision=${date.revision}');
    final body = Map<String, dynamic>.from(raw['draft']);
    final instant = DateTime.parse(body['scheduled_at'] as String);
    if (!instant.isUtc || !instant.isAtSameMomentAs(date.departure))
      throw const FormatException(
          'This date changed. Refresh the club schedule.');
    final local = instant.toLocal().toIso8601String();
    final points = body['waypoints'] as List? ?? [];
    final reviewed = RideModel.fromJson({
      ...body,
      'title': body['title'] ?? series.title,
      'waypoints': [
        for (var i = 0; i < points.length; i++)
          {...Map<String, dynamic>.from(points[i]), 'sequence_order': i}
      ]
    });
    return {
      ...copyRideTemplate(reviewed),
      'scheduled_at': instant.toUtc().toIso8601String(),
      'departure_date': local.substring(0, 10),
      'departure_time': local.substring(11, 16)
    };
  }
}
