import 'dart:async';
import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../core/network/api_client.dart';
import '../core/network/request_id.dart';
import '../core/storage/secure_storage.dart';

/// The device provider never receives a ride description or rider identity.
abstract class RidePushDevice {
  bool get supported;
  Future<void> initialize();
  Future<bool> permitted({required bool ask});
  Future<String?> token();
  Future<void> stop();
  Stream<String> get rotations;
  Stream<Map<String, dynamic>> get opened;
  Stream<Map<String, dynamic>> get foreground;
  Future<Map<String, dynamic>?> initial();
}

String? pushRideId(Map<String, dynamic> data) {
  final id = data['ride_id'];
  final version = int.tryParse(data['version']?.toString() ?? '');
  return id is String &&
          RegExp(r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
              .hasMatch(id) &&
          version != null &&
          version > 0
      ? id
      : null;
}

class RideUpdatePush {
  final RidePushDevice device;
  RideUpdatePush(this.device);
  static const _vault = FlutterSecureStorage();
  static const _path = '/rides/me/update-push';
  String get _key =>
      'push_v1_${base64UrlEncode(utf8.encode(ApiClient.baseUrl))}';
  StreamSubscription<String>? _rotation;
  StreamSubscription<Map<String, dynamic>>? _opened, _foreground;
  Future<void> _operations = Future.value();
  void Function(String id, bool opened)? _handler;
  final _seen = <(String, bool)>{};
  int _epoch = 0;
  int? _attachedAccount;
  String? _lastOwner, _registeredToken;
  Future<T> _ordered<T>(Future<T> Function() action) {
    final job = _operations.then((_) => action());
    _operations = job.then<void>((_) {}, onError: (Object _, StackTrace __) {});
    return job;
  }

  Future<String?> _subject() async {
    final parts = (await SecureStorage.getAccessToken())?.split('.');
    if (parts?.length != 3) return null;
    try {
      final claims = jsonDecode(
          utf8.decode(base64Url.decode(base64Url.normalize(parts![1]))));
      return claims is Map ? claims['sub'] as String? : null;
    } catch (_) {
      return null;
    }
  }

  Future<Map<String, dynamic>> _state() async {
    final raw = await _vault.read(key: _key);
    return raw == null
        ? {'id': newRequestId()}
        : Map<String, dynamic>.from(jsonDecode(raw));
  }

  Future<void> _save(Map<String, dynamic> record) =>
      _vault.write(key: _key, value: jsonEncode(record));
  Future<bool> available() async =>
      device.supported &&
      (await ApiClient.get('$_path/config'))['available'] == true;
  Future<bool> enabled() async {
    final sub = await _subject();
    return sub != null && (await _state())['owner'] == sub;
  }

  Future<void> _clearStreams() async {
    final streams = [_rotation, _opened, _foreground];
    _rotation = null;
    _opened = null;
    _foreground = null;
    for (final s in streams) {
      await s?.cancel();
    }
  }

  void detach() {
    _handler = null;
    _seen.clear();
    _registeredToken = null;
    _attachedAccount = null;
    _epoch++;
    unawaited(_clearStreams());
  }

  void _deliver(
      Map<String, dynamic>? raw, int epoch, int account, bool opened) {
    if (raw == null ||
        epoch != _epoch ||
        account != SecureStorage.sessionGeneration ||
        _attachedAccount != account) return;
    final id = pushRideId(raw);
    if (id == null || _handler == null) return;
    final messageId = raw['message_id'];
    if (messageId is String && messageId.isNotEmpty) {
      if (!_seen.add((messageId, opened))) return;
      if (_seen.length > 128) _seen.remove(_seen.first);
    }
    _handler!(id, opened);
  }

  Future<void> attach(void Function(String, bool) handler) async {
    if (!device.supported) return;
    _handler = handler;
    _seen.clear();
    final account = SecureStorage.sessionGeneration;
    _attachedAccount = account;
    final epoch = ++_epoch;
    await _ordered(() async {
      final sub = await _subject(), record = await _state();
      if (account != SecureStorage.sessionGeneration ||
          epoch != _epoch ||
          sub == null) return;
      _lastOwner = sub;
      await _clearStreams();
      if (record['pending'] == sub) {
        try {
          await ApiClient.delete('$_path/devices/${record['id']}');
          record.remove('pending');
          await _save(record);
        } catch (_) {}
      }
      if (record['owner'] != sub) {
        if (record['owner'] != null) {
          record['pending'] = record.remove('owner');
          await _save(record);
          try {
            await device.stop().timeout(const Duration(seconds: 6));
          } catch (_) {}
        }
        return;
      }
      if (!await available()) return;
      await device.initialize();
      if (!await device.permitted(ask: false)) {
        await _remove(record, sub, remote: true);
        return;
      }
      await _bind(record, sub, epoch, account, recoverTap: true);
    });
  }

  Future<void> enable() => _ordered(() async {
        final account = SecureStorage.sessionGeneration, epoch = _epoch;
        final sub = await _subject();
        if (sub == null || !await available())
          throw const FormatException(
              'Device notifications are unavailable for this account or deployment.');
        final record = await _state();
        if (account != SecureStorage.sessionGeneration || epoch != _epoch)
          throw const FormatException('Your session changed.');
        await device.initialize();
        if (!await device.permitted(ask: true))
          throw const FormatException(
              'Notifications are off in your device settings.');
        if (account != SecureStorage.sessionGeneration || epoch != _epoch)
          throw const FormatException(
              'Sign in again before enabling notifications.');
        _lastOwner = sub;
        // A lost registration reply is recoverable by disabling this installation.
        record['pending'] = sub;
        await _save(record);
        try {
          await _bind(record, sub, epoch, account);
          if (account != SecureStorage.sessionGeneration || epoch != _epoch)
            throw const FormatException('Your session changed.');
          record['owner'] = sub;
          record.remove('pending');
          await _save(record);
        } catch (_) {
          await _clearStreams();
          await _remove(record, sub,
              remote: account == SecureStorage.sessionGeneration);
          rethrow;
        }
      });
  Future<void> _bind(
      Map<String, dynamic> record, String sub, int epoch, int account,
      {bool recoverTap = false}) async {
    final token = await device.token().timeout(const Duration(seconds: 12));
    if (token == null || token.isEmpty)
      throw const FormatException(
          'The device has not issued a notification token yet. Try again.');
    if (account != SecureStorage.sessionGeneration || epoch != _epoch) return;
    await ApiClient.put('$_path/devices/${record['id']}',
        body: {'token': token});
    if (account != SecureStorage.sessionGeneration || epoch != _epoch) return;
    _registeredToken = token;
    await _clearStreams();
    _rotation = device.rotations.listen((token) {
      unawaited(_ordered(() async {
        final stored = await _state();
        if (account == SecureStorage.sessionGeneration &&
            epoch == _epoch &&
            stored['owner'] == sub) {
          await ApiClient.put('$_path/devices/${record['id']}',
              body: {'token': token});
          _registeredToken = token;
        }
      }).catchError((Object _) {}));
    });
    _opened = device.opened.listen((r) => _deliver(r, epoch, account, true));
    _foreground =
        device.foreground.listen((r) => _deliver(r, epoch, account, false));
    final initial = await device.initial();
    if (recoverTap) _deliver(initial, epoch, account, true);
  }

  Future<void> resume() => _ordered(() async {
        final account = SecureStorage.sessionGeneration, epoch = _epoch;
        final sub = await _subject(), record = await _state();
        if (!device.supported ||
            sub == null ||
            account != _attachedAccount ||
            account != SecureStorage.sessionGeneration ||
            epoch != _epoch) return;
        if (record['pending'] == sub && record['owner'] == null) {
          await ApiClient.delete('$_path/devices/${record['id']}');
          record.remove('pending');
          await _save(record);
          return;
        }
        if (record['owner'] != sub || (_rotation == null && !await available()))
          return;
        await device.initialize();
        if (!await device.permitted(ask: false)) {
          await _remove(record, sub, remote: true);
          return;
        }
        if (_rotation == null) {
          await _bind(record, sub, epoch, account, recoverTap: true);
          return;
        }
        final token = await device.token().timeout(const Duration(seconds: 12));
        if (token == null ||
            token == _registeredToken ||
            epoch != _epoch ||
            account != SecureStorage.sessionGeneration) return;
        await ApiClient.put('$_path/devices/${record['id']}',
            body: {'token': token});
        _registeredToken = token;
      });

  Future<bool> _remove(Map<String, dynamic> record, String owner,
      {required bool remote}) async {
    final account = SecureStorage.sessionGeneration;
    await _clearStreams();
    _registeredToken = null;
    record.remove('owner');
    record['pending'] = owner;
    await _save(record);
    // Only initialize or touch the native provider for a real opt-in.
    try {
      await device.stop().timeout(const Duration(seconds: 6));
    } catch (_) {}
    if (remote &&
        owner == await _subject() &&
        account == SecureStorage.sessionGeneration) {
      try {
        await ApiClient.delete('$_path/devices/${record['id']}');
        record.remove('pending');
        await _save(record);
        return true;
      } catch (_) {}
    }
    return false;
  }

  Future<bool> disable({bool expired = false}) {
    ++_epoch;
    return _ordered(() async {
      await _clearStreams();
      final sub = expired ? _lastOwner : await _subject();
      final record = await _state();
      if (sub == null || (record['owner'] != sub && record['pending'] != sub))
        return true;
      return _remove(record, sub, remote: !expired);
    });
  }
}
