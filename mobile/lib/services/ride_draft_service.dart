import 'dart:async';
import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../core/errors/exceptions.dart';
import '../core/network/api_client.dart';
import '../core/network/request_id.dart';
import '../core/storage/secure_storage.dart';
import '../models/ride_model.dart';

typedef DraftBody = Map<String, dynamic>;

DraftBody emptyRideDraft() => {
      'title': '',
      'description': '',
      'privacy': 'PUBLIC',
      'vehicle_profile': 'motorcycle',
      'departure_mode': 'SCHEDULED',
      'departure_date': '',
      'departure_time': '',
      'briefing': <String, dynamic>{},
      'waypoints': <dynamic>[],
      'image_url': '',
      'cover_upload_pending': false,
      'send_invites': false,
      'step': 1
    };

DraftBody copyRideTemplate(RideModel ride) => {
      ...emptyRideDraft(),
      'title': ride.title,
      'privacy': 'PRIVATE',
      'vehicle_profile': ride.vehicleProfile,
      'briefing': {
        for (final key in [
          'experience_level',
          'pace_policy',
          'terrain',
          'pillion_policy',
          'approval_policy',
          'participant_cap'
        ])
          if (ride.briefing[key] != null) key: ride.briefing[key]
      },
      'waypoints': [
        for (final w in ride.waypoints)
          {
            'id': newRequestId(),
            'name': w.name,
            'latitude': w.latitude,
            'longitude': w.longitude,
            'stop_plan': {
              for (final key in ['kind', 'dwell_minutes'])
                if (w.stopPlan[key] != null) key: w.stopPlan[key]
            }
          }
      ]
    };

bool sameDraftValue(dynamic a, dynamic b) {
  if (a is List && b is List) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (!sameDraftValue(a[i], b[i])) return false;
    }
    return true;
  }
  if (a is Map && b is Map)
    return a.length == b.length &&
        a.keys.every((k) => b.containsKey(k) && sameDraftValue(a[k], b[k]));
  return a == b;
}

class RideDraftService {
  static const _path = '/rides/me/draft';
  static const _vault = FlutterSecureStorage();
  static Future<void>? _writes;
  static final Map<String, int> _leases = {};
  final int account = SecureStorage.sessionGeneration;
  final void Function() changed;
  RideDraftService(this.changed);
  String? _key;
  int _lease = 0;
  int? revision, conflictRevision;
  String? conflictTitle;
  Future<RideModel>? _publishing;
  DraftBody? draft, pendingPublish;
  bool ready = false,
      dirty = false,
      deleting = false,
      conflict = false,
      networkError = false,
      syncing = false,
      localError = false;
  String? error;
  Future<void>? _sync;
  bool _reading = false;
  Timer? _debounce;

  bool get current =>
      account == SecureStorage.sessionGeneration &&
      (_key == null || _leases[_key] == _lease);
  bool get locked => !current || !ready || deleting || pendingPublish != null;
  String get status {
    if (!ready) return error ?? 'Opening your draft…';
    if (pendingPublish != null)
      return 'Publication is unconfirmed. Retry the same request to check the result.';
    if (conflict)
      return conflictRevision == null
          ? 'The account draft changed. Compare with your account before choosing a copy.'
          : 'The account draft changed to “${conflictTitle ?? 'Discarded draft'}” (revision $conflictRevision). Choose which version to keep.';
    if (localError)
      return 'Device storage failed. Keep this screen open and retry saving.';
    if (deleting)
      return 'Discard pending. Connect to remove the account draft.';
    if (syncing) return 'Saving draft…';
    if (networkError)
      return error ?? 'Account sync unavailable. Retry when connected.';
    if (dirty) return 'Saving your changes…';
    return draft == null ? 'No saved draft' : 'Draft saved to your account';
  }

  void _check() {
    if (!current)
      throw const FormatException(
          'Reopen your draft with the current account.');
  }

  void _notify() {
    if (current) changed();
  }

  Future<void> open() async {
    try {
      final token = await SecureStorage.getAccessToken();
      final parts = token?.split('.');
      if (parts?.length != 3)
        throw const FormatException('Sign in again to save ride drafts.');
      final claims = jsonDecode(
          utf8.decode(base64Url.decode(base64Url.normalize(parts![1]))));
      final sub = claims is Map ? claims['sub'] : null;
      if (sub is! String || sub.isEmpty)
        throw const FormatException('Sign in again to save ride drafts.');
      _check();
      // Drain the previous planner's device writes before taking its lease.
      final writes = _writes;
      if (writes != null) await writes;
      _check();
      _key = 'ride_planner_v1_${base64UrlEncode(utf8.encode(jsonEncode([
            ApiClient.baseUrl,
            sub
          ])))}';
      _lease = (_leases[_key] ?? 0) + 1;
      _leases[_key!] = _lease;
      final saved = await _vault.read(key: _key!);
      _check();
      if (saved != null) {
        final record = jsonDecode(saved) as Map;
        revision = record['revision'];
        draft = record['draft'];
        dirty = record['dirty'] == true;
        deleting = record['deleting'] == true;
        pendingPublish = record['publish'];
      }
      ready = true;
      await reconcile();
    } catch (e) {
      error = e.toString();
      _notify();
    }
  }

  Future<void> _persist() {
    final key = _key, lease = _lease;
    if (key == null)
      return Future.error(
          const FormatException('Sign in again to save ride drafts.'));
    final encoded = jsonEncode({
      'revision': revision,
      'draft': draft,
      'dirty': dirty,
      'deleting': deleting,
      'publish': pendingPublish
    });
    Future<void> write() async {
      if (_leases[key] != lease) return;
      try {
        await SecureStorage.writePrivateDraft(key, encoded, account);
        localError = false;
      } catch (_) {
        localError = true;
        _notify();
        rethrow;
      }
    }

    final previous = _writes;
    final save = previous == null
        ? Future.microtask(write)
        : previous.then((_) => write());
    final done = save.catchError((Object _) {});
    _writes = done;
    unawaited(done.then((_) {
      if (identical(_writes, done)) _writes = null;
    }));
    return save;
  }

  void edit(DraftBody value) {
    _check();
    if (locked) return;
    draft = jsonDecode(jsonEncode(value));
    dirty = true;
    unawaited(_persist().catchError((Object _) {}));
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 600),
        () => unawaited(flush().catchError((Object _) {})));
    _notify();
  }

  Future<Map> _remote() async {
    _check();
    final result = await ApiClient.get(_path);
    _check();
    return result as Map;
  }

  void _accept(Map remote) {
    revision = remote['revision'] as int;
    draft = remote['draft'];
    dirty = false;
    deleting = false;
    conflict = false;
    networkError = false;
    error = null;
  }

  Future<void> reconcile(
      {bool useAccount = false, bool usePhone = false}) async {
    _debounce?.cancel();
    await _sync;
    if (_reading) return;
    if (pendingPublish != null && !useAccount) {
      _notify();
      return;
    }
    _reading = true;
    try {
      final remote = await _remote();
      if (useAccount || (!dirty && !deleting)) {
        pendingPublish = null;
        _accept(remote);
      } else if (usePhone && remote['revision'] == conflictRevision) {
        revision = remote['revision'];
        conflict = false;
      } else if (usePhone) {
        _showConflict(remote);
      } else if ((revision == null && remote['draft'] == null) ||
          remote['revision'] == revision) {
        revision = remote['revision'];
        conflict = false;
      } else if (sameDraftValue(remote['draft'], deleting ? null : draft)) {
        _accept(remote);
      } else {
        _showConflict(remote);
      }
      networkError = false;
      error = null;
      await _persist();
      _reading = false;
      if (!conflict && (dirty || deleting)) await flush();
    } catch (e) {
      networkError = true;
      error =
          'Account sync unavailable. Your last device copy is available. ${e.toString()}';
    } finally {
      _reading = false;
    }
    _notify();
  }

  void _showConflict(Map remote) {
    conflict = true;
    conflictRevision = remote['revision'];
    conflictTitle = (remote['draft'] as Map?)?['title'] as String?;
  }

  Future<void> flush() async {
    _debounce?.cancel();
    if (_sync != null) {
      await _sync;
      return;
    }
    _check();
    if (_reading ||
        !ready ||
        conflict ||
        pendingPublish != null ||
        (!dirty && !deleting)) return;
    final save = _writeRemote();
    _sync = save;
    try {
      await save;
    } finally {
      if (identical(_sync, save)) _sync = null;
    }
  }

  Future<void> _writeRemote() async {
    syncing = true;
    _notify();
    try {
      while (dirty || deleting) {
        if (revision == null) {
          final remote = await _remote();
          if (remote['draft'] != null) {
            _showConflict(remote);
            return;
          }
          revision = remote['revision'];
        }
        _check();
        final sent = draft, removing = deleting;
        final result = removing
            ? await ApiClient.delete('$_path?expected_revision=$revision')
            : await ApiClient.put(_path,
                body: {'expected_revision': revision, 'draft': sent!});
        _check();
        revision = result['revision'] as int;
        if (removing) {
          draft = null;
          deleting = false;
          dirty = false;
        } else if (identical(sent, draft)) {
          dirty = false;
        }
        networkError = false;
        error = null;
        await _persist();
      }
    } catch (e) {
      if (e is ServerException && e.statusCode == 409) {
        conflict = true;
        conflictRevision = null;
        try {
          final remote = await _remote();
          if (sameDraftValue(remote['draft'], deleting ? null : draft)) {
            _accept(remote);
            await _persist();
          } else {
            _showConflict(remote);
          }
        } catch (_) {}
      } else {
        networkError = true;
        error = e is ServerException && (e.statusCode ?? 500) < 500
            ? 'The account could not save these fields. ${e.message} Your changes are on this phone.'
            : 'Draft sync failed. Retry when connected. ${e.toString()}';
      }
    } finally {
      syncing = false;
      _notify();
    }
  }

  Future<void> discard() async {
    _debounce?.cancel();
    await _sync;
    _check();
    if (conflict || pendingPublish != null) return;
    draft = null;
    dirty = false;
    deleting = true;
    await _persist();
    _notify();
    await flush();
  }

  Future<RideModel> publish(DraftBody payload) {
    final existing = _publishing;
    if (existing != null) return existing;
    late final Future<RideModel> operation;
    operation = _publish(payload).whenComplete(() {
      if (identical(_publishing, operation)) _publishing = null;
    });
    return _publishing = operation;
  }

  Future<RideModel> _publish(DraftBody payload) async {
    if (pendingPublish == null) {
      if (draft?['cover_upload_pending'] == true)
        throw const FormatException(
            'Finish or remove the interrupted cover before publishing.');
      await flush();
      _check();
      if (dirty || conflict || deleting || revision == null || draft == null)
        throw const FormatException(
            'Sync and review the account draft before publishing.');
      pendingPublish = {
        'key': newRequestId(),
        'revision': revision,
        'body': payload
      };
    }
    // The outbox is scoped to this exact account. Successful server creation
    // can be recovered after a timeout, even when the draft was consumed.
    await _persist();
    _check();
    final job = pendingPublish!;
    try {
      final result = await ApiClient.request('POST',
          '/rides?draft_revision=${job['revision']}&draft_request_id=${job['key']}',
          body: Map<String, dynamic>.from(job['body']),
          headers: {'Idempotency-Key': job['key'] as String},
          expectedGeneration: account);
      _check();
      if (result is! Map ||
          result['id'] is! String ||
          (result['id'] as String).trim().isEmpty) {
        throw const FormatException(
            'Could not confirm publication. Retry the saved request.');
      }
      final ride = RideModel.fromJson(Map<String, dynamic>.from(result));
      revision = (job['revision'] as int) + 1;
      pendingPublish = null;
      draft = null;
      dirty = false;
      deleting = false;
      conflict = false;
      await _persist();
      _notify();
      return ride;
    } catch (e) {
      if (e is ServerException &&
          [400, 403, 404, 409, 422].contains(e.statusCode)) {
        pendingPublish = null;
        if (e.statusCode == 409) {
          conflict = true;
          dirty = true;
          conflictRevision = null;
          try {
            _showConflict(await _remote());
          } catch (_) {}
        }
        await _persist();
      }
      _notify();
      rethrow;
    }
  }

  void leave() {
    _debounce?.cancel();
    if (ready && current && pendingPublish == null)
      unawaited(flush().catchError((Object _) {}));
  }
}
