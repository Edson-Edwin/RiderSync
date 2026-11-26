import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../core/errors/exceptions.dart';
import '../core/network/api_client.dart';
import '../core/network/request_id.dart';
import '../core/storage/secure_storage.dart';

final _uuid = RegExp(
    r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$');
bool validStaffId(String value) => _uuid.hasMatch(value.trim());
bool validEntryCode(String value) =>
    value.startsWith('RS1-') && _uuid.hasMatch(value.substring(4));

enum EventStaffRole {
  owner,
  cohost,
  checkIn,
  invited,
  none;

  bool get managesGuests => this == owner || this == cohost;
  bool get admits => managesGuests || this == checkIn;
  static EventStaffRole parse(Object? raw) => switch (raw) {
        'OWNER' => owner,
        'COHOST' => cohost,
        'CHECK_IN' => checkIn,
        'INVITED' => invited,
        _ => none
      };
}

class EventGuest {
  final String id, status, reference;
  final bool checkedIn;
  EventGuest.fromJson(Map data)
      : id = data['user_id'] as String? ?? '',
        reference = data['guest_ref'] as String? ?? '',
        status = data['status'] as String,
        checkedIn = data['checked_in'] == true;
  bool get canApprove => status == 'WAITLISTED' && !checkedIn;
  bool get canCancel =>
      (status == 'WAITLISTED' || status == 'GOING') && !checkedIn;
}

class EventOps {
  final String eventId;
  EventOps(this.eventId);
  String get _root => '/events/${Uri.encodeComponent(eventId)}/ops';
  static Future<({List<Map<String, dynamic>> rows, bool hasMore})> assignments(
      int page) async {
    final raw = await ApiClient.get('/events/me/staff?page=$page');
    return (
      rows: <Map<String, dynamic>>[
        for (final row in raw['events']) Map<String, dynamic>.from(row)
      ],
      hasMore: raw['has_more'] == true
    );
  }

  Future<({EventStaffRole role, String? offered, String? guestRef})>
      access() async {
    final data = await ApiClient.get('$_root/me');
    return (
      role: EventStaffRole.parse(data['role']),
      offered: data['invited_role'] as String?,
      guestRef: data['guest_ref'] as String?
    );
  }

  Future<void> accept(String offered) async {
    if (!{'COHOST', 'CHECK_IN'}.contains(offered))
      throw const FormatException('Refresh the invitation to see its role.');
    await ApiClient.post('$_root/accept', body: {'role': offered});
  }

  Future<({List<EventGuest> rows, bool hasMore})> guests(int page,
      {bool export = false}) async {
    final raw = await ApiClient.get(
        '$_root/${export ? 'export' : 'guests'}?page=$page');
    return (
      rows: <EventGuest>[
        for (final row in raw['guests']) EventGuest.fromJson(row)
      ],
      hasMore: raw['has_more'] == true
    );
  }

  Future<void> manageGuest(String id, {required bool approve}) async {
    await ApiClient.post(
        '$_root/guests/${Uri.encodeComponent(id)}/${approve ? 'approve' : 'cancel'}');
  }

  Future<({List<Map<String, dynamic>> rows, bool hasMore})> staff(
      int page) async {
    final raw = await ApiClient.get('$_root/staff?page=$page');
    return (
      rows: <Map<String, dynamic>>[
        for (final row in raw['staff']) Map<String, dynamic>.from(row)
      ],
      hasMore: raw['has_more'] == true
    );
  }

  Future<void> invite(String id, String role) async {
    if (!validStaffId(id) || !{'COHOST', 'CHECK_IN'}.contains(role))
      throw const FormatException('Choose a valid account ID and staff role.');
    await ApiClient.put('$_root/staff/${Uri.encodeComponent(id.trim())}',
        body: {'role': role});
  }

  Future<void> revoke(String id) async {
    await ApiClient.delete('$_root/staff/${Uri.encodeComponent(id)}');
  }

  Future<({String code, String? guestRef})> entryPass() async {
    final raw = await ApiClient.get('$_root/pass');
    final code = raw['code'];
    if (code is! String || !validEntryCode(code))
      throw const FormatException('Entry pass unavailable.');
    return (code: code, guestRef: raw['guest_ref'] as String?);
  }

  Future<String> exportCsv({required bool Function() stillAuthorized}) async {
    final rows = <String, EventGuest>{};
    var page = 0;
    bool more;
    do {
      if (!stillAuthorized()) throw UnauthorizedException();
      final result = await guests(page++, export: true);
      for (final item in result.rows) {
        rows[item.reference] = item;
      }
      more = result.hasMore;
    } while (more);
    if (!stillAuthorized()) throw UnauthorizedException();
    // Only emit known server enum values and event-specific guest references. Never spreadsheet formulas or bearer codes.
    final csv = StringBuffer('guest_ref,status,checked_in\r\n');
    for (final r in rows.values) {
      if (!RegExp(r'^G-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$')
              .hasMatch(r.reference) ||
          !{'GOING', 'WAITLISTED', 'CANCELLED'}.contains(r.status))
        throw const FormatException(
            'Guest export contains an unsupported record.');
      csv.write('${r.reference},${r.status},${r.checkedIn}\r\n');
    }
    return csv.toString();
  }

  Future<String> submitCode(String code, String request) async {
    final raw = await ApiClient.post('$_root/check-in',
        body: {'code': code, 'attempt_id': request});
    final status = raw is Map ? raw['status'] : null;
    if (status != 'ADMITTED' && status != 'ALREADY_ADMITTED')
      throw const FormatException('Admission result could not be confirmed.');
    return status as String;
  }
}

class EntryAttempt {
  final String code, id;
  EntryAttempt(this.code, this.id);
}

/// Save the exact uncertain request in the platform vault before contacting the door service.
class EventCheckIn {
  final EventOps ops;
  final int _session = SecureStorage.sessionGeneration;
  static const _vault = FlutterSecureStorage();
  static final _inFlight = <String>{};
  EventCheckIn(this.ops);
  bool get current => SecureStorage.sessionGeneration == _session;
  Future<String> _key() async {
    final token = await SecureStorage.getAccessToken();
    if (!current || token == null) throw UnauthorizedException();
    final parts = token.split('.');
    if (parts.length != 3) throw UnauthorizedException();
    final claims = jsonDecode(
        utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))));
    if (claims is! Map ||
        claims['sub'] is! String ||
        (claims['sub'] as String).isEmpty) throw UnauthorizedException();
    final identity =
        jsonEncode([ApiClient.baseUrl, claims['sub'], ops.eventId]);
    return 'event_door_${base64Url.encode(utf8.encode(identity))}';
  }

  Future<EntryAttempt?> _read(String key) async {
    final raw = await _vault.read(key: key);
    if (raw == null) return null;
    try {
      final record = jsonDecode(raw);
      if (record is Map &&
          record['id'] is String &&
          record['code'] is String &&
          validStaffId(record['id']) &&
          validEntryCode(record['code'])) {
        return EntryAttempt(record['code'], record['id']);
      }
    } on FormatException {
      // Never treat a damaged receipt as a confirmed admission.
    }
    await _vault.delete(key: key);
    return null;
  }

  Future<EntryAttempt?> restore() async => _read(await _key());
  Future<void> clear() async {
    final key = await _key();
    if (!_inFlight.contains(key)) await _vault.delete(key: key);
  }

  Future<String> check(String entered) async {
    final code = entered.trim();
    if (!validEntryCode(code))
      throw const FormatException(
          'Paste the RS1- entry code from the guest’s pass.');
    final key = await _key();
    if (!_inFlight.add(key))
      throw const FormatException('An admission check is already running.');
    try {
      final held = await _read(key);
      if (held != null && held.code != code)
        throw const FormatException(
            'Retry the previous guest’s unconfirmed check first.');
      final attempt = held ?? EntryAttempt(code, newRequestId());
      if (held == null)
        await SecureStorage.writePrivateDraft(
            key, jsonEncode({'code': attempt.code, 'id': attempt.id}), _session);
      if (!current) throw UnauthorizedException();
      String status;
      try {
        status = await ops.submitCode(code, attempt.id);
      } on ServerException catch (e) {
        if ([400, 403, 404, 409, 410, 422].contains(e.statusCode))
          await _vault.delete(key: key);
        rethrow;
      }
      await _vault.delete(key: key);
      if (!current) throw UnauthorizedException();
      return status;
    } finally {
      _inFlight.remove(key);
    }
  }
}
