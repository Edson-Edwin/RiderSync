import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class SecureStorage {
  static const _storage = FlutterSecureStorage();
  static int sessionGeneration = 0;
  static Future<void>? _credentialsReady;

  static Future<void> _writeCredentials(Future<void> Function() write) {
    final previous = _credentialsReady;
    final result = previous == null ? write() : previous.then((_) => write());
    final pending =
        result.then<void>((_) {}, onError: (Object _, StackTrace __) {});
    _credentialsReady = pending;
    pending.then((_) {
      if (identical(_credentialsReady, pending)) _credentialsReady = null;
    });
    return result;
  }

  static final _sessionChanges = StreamController<int>.broadcast();
  static Stream<int> get sessionChanges => _sessionChanges.stream;
  static void _changeSession() {
    sessionGeneration++;
    _sessionChanges.add(sessionGeneration);
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS) {
      unawaited(_dismissPrivateSheets());
    }
  }

  static Future<void> _dismissPrivateSheets() async {
    try {
      await const MethodChannel('io.ridersync.mobile/handoff')
          .invokeMethod<void>('dismissPrivateSheets');
    } on MissingPluginException {
      // Widget tests and Flutter-only hosts have no native sheets.
    } on PlatformException {
      // A terminating scene may have already dropped the presenter.
    }
  }

  static const String _accessTokenKey = 'access_token';
  static const String _refreshTokenKey = 'refresh_token';

  // Keychain can outlive the app container. An installation without the
  // marker must start signed out before any account can read the old vault.
  static Future<void> prepareIosInstallation() async {
    const marker = MethodChannel('io.ridersync.mobile/installation');
    if (await marker.invokeMethod<bool>('isInitialized') == true) return;
    await clearTokens();
    for (final key in (await _storage.readAll())
        .keys
        .where((key) => key.startsWith('push_v1_'))
        .toList()) {
      await _storage.delete(key: key);
    }
    await marker.invokeMethod<void>('markInitialized');
  }

  static Future<void> saveTokens(
      {required String accessToken,
      String? refreshToken,
      bool renewing = false}) async {
    if (!renewing) _changeSession();
    await _writeCredentials(() async {
      await _storage.write(key: _accessTokenKey, value: accessToken);
      if (refreshToken != null) {
        await _storage.write(key: _refreshTokenKey, value: refreshToken);
      } else {
        await _storage.delete(key: _refreshTokenKey);
      }
    });
  }

  static Future<String?> getAccessToken() async {
    final pending = _credentialsReady;
    if (pending != null) await pending;
    return await _storage.read(key: _accessTokenKey);
  }

  static Future<String?> getRefreshToken() async {
    final pending = _credentialsReady;
    if (pending != null) await pending;
    return await _storage.read(key: _refreshTokenKey);
  }

  static Future<void> writePrivateDraft(
          String key, String value, int generation) =>
      _writeCredentials(() async {
        if (generation != sessionGeneration) {
          throw const FormatException(
              'Reopen this action with the current account.');
        }
        await _storage.write(key: key, value: value);
      });

  static Future<void> clearTokens() async {
    _changeSession();
    await _writeCredentials(() async {
      await _storage.delete(key: _accessTokenKey);
      await _storage.delete(key: _refreshTokenKey);
      await OfflinePackStorage.clear();
      final keys = (await _storage.readAll())
          .keys
          .where((key) =>
              key.startsWith('sos_request_') ||
              key.startsWith('ride_planner_v1_') ||
              key.startsWith('ride-publication:') ||
              key.startsWith('event_door_') ||
              key.startsWith('rental_retry_'))
          .toList();
      for (final key in keys) {
        await _storage.delete(key: key);
      }
    });
  }
}

// Pack records share the platform credential vault. The prefix partitions them
// from other secrets; the API origin and JWT subject partition rider accounts.
class OfflinePackStorage {
  static const _namespace = 'ridersync_pack_v1_';
  static Future<void>? _queue;
  final String _prefix;
  final int _generation;
  OfflinePackStorage._(this._prefix, this._generation);

  static Future<OfflinePackStorage> open(String origin) async {
    final generation = SecureStorage.sessionGeneration;
    final parts = (await SecureStorage.getAccessToken())?.split('.');
    if (parts?.length == 3) {
      try {
        final claims = jsonDecode(
            utf8.decode(base64Url.decode(base64Url.normalize(parts![1]))));
        final subject = claims is Map ? claims['sub'] : null;
        if (subject is String &&
            subject.isNotEmpty &&
            generation == SecureStorage.sessionGeneration) {
          final account =
              base64UrlEncode(utf8.encode(jsonEncode([origin, subject])));
          return OfflinePackStorage._('$_namespace${account}_', generation);
        }
      } on FormatException {
        // Unrecognized sessions cannot open an account's saved packs.
      }
    }
    throw const FormatException('Sign in again to manage offline ride packs.');
  }

  static Future<T> _serialized<T>(Future<T> Function() operation) {
    final previous = _queue;
    final result = previous == null
        ? Future.microtask(operation)
        : previous.then((_) => operation());
    final done =
        result.then<void>((_) {}, onError: (Object _, StackTrace __) {});
    _queue = done;
    done.then((_) {
      if (identical(_queue, done)) _queue = null;
    });
    return result;
  }

  void checkSession() {
    if (_generation != SecureStorage.sessionGeneration) {
      throw const FormatException(
          'Reopen offline packs with the current account.');
    }
  }

  Future<List<String>> list() => _serialized(() async {
        checkSession();
        final records = await SecureStorage._storage.readAll();
        checkSession();
        return records.entries
            .where((e) => e.key.startsWith(_prefix))
            .map((e) => e.value)
            .toList();
      });

  Future<String?> read(String id) => _serialized(() async {
        checkSession();
        final value = await SecureStorage._storage.read(key: '$_prefix$id');
        checkSession();
        return value;
      });

  Future<void> write(String id, String encoded) => _serialized(() async {
        checkSession();
        await SecureStorage._storage.write(key: '$_prefix$id', value: encoded);
      });

  Future<void> remove(String id) => _serialized(() async {
        checkSession();
        await SecureStorage._storage.delete(key: '$_prefix$id');
      });

  static Future<void> clear() => _serialized(() async {
        final keys = (await SecureStorage._storage.readAll())
            .keys
            .where((k) => k.startsWith(_namespace))
            .toList();
        for (final key in keys) {
          await SecureStorage._storage.delete(key: key);
        }
      });
}
