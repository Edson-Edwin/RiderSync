import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import '../storage/secure_storage.dart';
import '../errors/exceptions.dart';

/// One transport and credential store for every mobile feature.
class ApiClient {
  static String? _overrideUrl;
  static String get baseUrl {
    final configured =
        _overrideUrl ?? const String.fromEnvironment('API_BASE_URL');
    final developmentHost =
        defaultTargetPlatform == TargetPlatform.iOS ? '127.0.0.1' : '10.0.2.2';
    final fallback = kIsWeb
        ? '${Uri.base.origin}/api/v1'
        : 'http://$developmentHost:8001/api/v1';
    final url = (configured.isEmpty ? fallback : configured)
        .replaceAll(RegExp(r'/+$'), '');
    return url.endsWith('/api/v1') ? url : '$url/api/v1';
  }

  static void setBaseUrl(String url) => _overrideUrl = url;
  static http.Client client = http.Client();
  static Future<bool>? _refreshing;
  static int? _refreshGeneration;
  static VoidCallback? onSessionExpired;

  static Future<bool> refreshSession() {
    final generation = SecureStorage.sessionGeneration;
    if (_refreshing != null && _refreshGeneration == generation) {
      return _refreshing!;
    }
    _refreshGeneration = generation;
    late final Future<bool> pending;
    pending = _refresh(generation).whenComplete(() {
      if (identical(_refreshing, pending)) {
        _refreshing = null;
        _refreshGeneration = null;
      }
    });
    return _refreshing = pending;
  }

  static Future<bool> _refresh(int generation) async {
    final token = await SecureStorage.getRefreshToken();
    if (token == null || SecureStorage.sessionGeneration != generation) {
      return false;
    }
    final response = await client
        .post(Uri.parse('$baseUrl/auth/refresh'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({'refresh_token': token}))
        .timeout(const Duration(seconds: 15));
    if (response.statusCode == 401 ||
        response.statusCode == 403 ||
        response.statusCode == 400) {
      return false;
    }
    final data = processResponseDirect(response);
    if (await SecureStorage.getRefreshToken() != token ||
        generation != SecureStorage.sessionGeneration) {
      return false;
    }
    await SecureStorage.saveTokens(
        accessToken: data['access_token'],
        refreshToken: data['refresh_token'],
        renewing: true);
    return true;
  }

  static dynamic processResponseDirect(http.Response response) {
    dynamic data;
    try {
      data = response.body.isEmpty ? null : jsonDecode(response.body);
    } on FormatException {
      if (response.statusCode >= 200 && response.statusCode < 300) {
        throw ServerException(
            'The service returned an unreadable response. Please retry.');
      }
      data = null;
    }
    if (response.statusCode >= 200 && response.statusCode < 300) return data;
    if (response.statusCode == 401) {
      throw UnauthorizedException(
          'Your session has expired. Please sign in again.');
    }
    final message =
        data is Map ? (data['message'] ?? data['error'])?.toString() : null;
    throw ServerException(
        message ??
            (response.statusCode == 403
                ? 'You do not have permission to do that.'
                : 'Could not complete the request. Please try again.'),
        response.statusCode,
        data is Map && data['field'] is String
            ? data['field'] as String
            : null);
  }

  static Future<dynamic> request(String method, String endpoint,
      {Map<String, dynamic>? body,
      Map<String, String>? headers,
      int? expectedGeneration,
      bool requiresAuth = true,
      bool form = false,
      bool Function()? canSend}) async {
    try {
      final generation = SecureStorage.sessionGeneration;
      void checkAccount() {
        if (expectedGeneration != null &&
            expectedGeneration != SecureStorage.sessionGeneration) {
          throw UnauthorizedException('The signed-in account changed.');
        }
      }

      checkAccount();
      String? sentToken;
      Future<http.Response> send() async {
        final req = http.Request(method, Uri.parse('$baseUrl$endpoint'));
        if (headers != null) req.headers.addAll(headers);
        req.headers['Accept'] = 'application/json';
        if (requiresAuth) {
          final token = await SecureStorage.getAccessToken();
          if (generation != SecureStorage.sessionGeneration) {
            throw UnauthorizedException('The signed-in account changed.');
          }
          sentToken = token;
          if (token != null) req.headers['Authorization'] = 'Bearer $token';
        }
        if (form) {
          req.bodyFields =
              body!.map((key, value) => MapEntry(key, value.toString()));
        } else {
          req.headers['Content-Type'] = 'application/json';
          if (body != null) req.body = jsonEncode(body);
        }
        if (canSend?.call() == false) {
          throw const FormatException('The location sharing session ended.');
        }
        checkAccount();
        return http.Response.fromStream(await client.send(req))
            .timeout(const Duration(seconds: 15));
      }

      var response = await send().timeout(const Duration(seconds: 15));
      if (requiresAuth && response.statusCode == 401) {
        // A response from a previous account must never refresh or clear the
        // credentials of the person who signed in while it was in flight.
        if (generation != SecureStorage.sessionGeneration) {
          return processResponseDirect(response);
        }
        final currentToken = await SecureStorage.getAccessToken();
        if (generation != SecureStorage.sessionGeneration) {
          throw UnauthorizedException('The signed-in account changed.');
        }
        final alreadyRenewed =
            currentToken != null && currentToken != sentToken;
        if (alreadyRenewed || await refreshSession()) {
          if (generation != SecureStorage.sessionGeneration) {
            return processResponseDirect(response);
          }
          response = await send().timeout(const Duration(seconds: 15));
        }
        if (response.statusCode == 401 &&
            generation == SecureStorage.sessionGeneration) {
          await SecureStorage.clearTokens();
          onSessionExpired?.call();
        }
      }
      if (requiresAuth &&
          generation != SecureStorage.sessionGeneration &&
          response.statusCode != 401) {
        throw UnauthorizedException('The signed-in account changed.');
      }
      checkAccount();
      return processResponseDirect(response);
    } on http.ClientException {
      throw NetworkException(
          'Cannot reach RiderSync. Check your connection and try again.');
    } on TimeoutException {
      throw NetworkException(
          'The connection is taking too long. Please try again.');
    }
  }

  static Future<dynamic> get(String path, {bool requiresAuth = true}) =>
      request('GET', path, requiresAuth: requiresAuth);
  static Future<dynamic> post(String path,
          {Map<String, dynamic>? body,
          Map<String, String>? headers,
          bool requiresAuth = true}) =>
      request('POST', path,
          body: body, headers: headers, requiresAuth: requiresAuth);
  static Future<dynamic> put(String path,
          {Map<String, dynamic>? body, bool requiresAuth = true}) =>
      request('PUT', path, body: body, requiresAuth: requiresAuth);
  static Future<dynamic> patch(String path, {Map<String, dynamic>? body}) =>
      request('PATCH', path, body: body);
  static Future<dynamic> delete(String path, {bool requiresAuth = true}) =>
      request('DELETE', path, requiresAuth: requiresAuth);
  static Future<dynamic> postFormUrlEncoded(String path,
          {required Map<String, String> body, bool requiresAuth = false}) =>
      request('POST', path, body: body, requiresAuth: requiresAuth, form: true);
}
