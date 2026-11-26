import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../core/errors/exceptions.dart';
import '../core/network/api_client.dart';
import '../core/network/request_id.dart';
import '../core/storage/secure_storage.dart';
import '../models/ride_model.dart';

class RidePublicationService {
  static const _storage = FlutterSecureStorage();
  static final _writing = <String>{};

  static Future<String?> _scope() async {
    final token = await SecureStorage.getAccessToken();
    final segments = token?.split('.');
    if (segments == null || segments.length < 2) return null;
    try {
      final claims = jsonDecode(
          utf8.decode(base64Url.decode(base64Url.normalize(segments[1]))));
      if (claims is! Map ||
          claims['sub'] is! String ||
          (claims['sub'] as String).isEmpty) {
        return null;
      }
      return 'ride-publication:${jsonEncode([
            ApiClient.baseUrl,
            claims['iss'],
            claims['sub']
          ])}';
    } on FormatException {
      return null;
    }
  }

  static Future<Map<String, dynamic>?> _read(String scope) async {
    final saved = await _storage.read(key: scope);
    if (saved == null) return null;
    final job = jsonDecode(saved);
    if (job is! Map<String, dynamic> ||
        job['key'] is! String ||
        job['body'] is! String) {
      throw const FormatException(
          'Could not read the saved publication. Check your rides.');
    }
    return job;
  }

  static Future<String?> pendingKey() async {
    final generation = SecureStorage.sessionGeneration;
    final scope = await _scope();
    final job = scope == null ? null : await _read(scope);
    if (generation != SecureStorage.sessionGeneration) return null;
    return job?['key'] as String?;
  }

  static Future<void> dismiss(String key) async {
    final scope = await _scope();
    if (scope == null || !_writing.add(scope)) return;
    try {
      if ((await _read(scope))?['key'] == key) {
        await _storage.delete(key: scope);
      }
    } finally {
      _writing.remove(scope);
    }
  }

  static Future<RideModel> publish(Map<String, dynamic>? payload,
      {String? retryKey}) async {
    final generation = SecureStorage.sessionGeneration;
    void checkAccount() {
      if (generation != SecureStorage.sessionGeneration) {
        throw UnauthorizedException('The signed-in account changed.');
      }
    }

    final scope = await _scope();
    checkAccount();
    if (scope == null) {
      throw UnauthorizedException('Sign in before publishing a ride.');
    }
    if (!_writing.add(scope)) {
      throw const FormatException('Wait for the current publication.');
    }
    try {
      var job = await _read(scope);
      if (retryKey != null) {
        if (job == null || job['key'] != retryKey) {
          throw const FormatException(
              'This publication has already been handled. Check your rides.');
        }
      } else {
        if (payload == null) {
          throw const FormatException('Ride details are required.');
        }
        final body = jsonEncode(payload);
        if (job != null && job['body'] != body) {
          throw const FormatException(
              'Retry or dismiss the previous publication first.');
        }
        if (job == null) {
          job = {'key': newRequestId(), 'body': body};
          await SecureStorage.writePrivateDraft(
              scope, jsonEncode(job), generation);
        }
      }
      checkAccount();
      final result = await ApiClient.request('POST', '/rides',
          headers: {'Idempotency-Key': job['key'] as String},
          body: jsonDecode(job['body']),
          expectedGeneration: generation);
      checkAccount();
      if (result is! Map<String, dynamic> ||
          result['id'] is! String ||
          (result['id'] as String).trim().isEmpty) {
        throw const FormatException(
            'Could not confirm publication. Retry the saved request.');
      }
      final ride = RideModel.fromJson(result);
      await _storage.delete(key: scope);
      checkAccount();
      return ride;
    } on ServerException catch (e) {
      if ([400, 410, 422].contains(e.statusCode)) {
        await _storage.delete(key: scope);
      }
      rethrow;
    } finally {
      _writing.remove(scope);
    }
  }
}
