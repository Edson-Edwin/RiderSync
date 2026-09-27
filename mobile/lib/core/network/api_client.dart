import 'dart:convert';
import 'dart:async';
import 'dart:io';
import 'package:http/http.dart' as http;
import '../storage/secure_storage.dart';
import '../errors/exceptions.dart';

class ApiClient {
  static String get baseUrl {
    String url = const String.fromEnvironment(
      'API_BASE_URL',
      defaultValue: 'http://192.168.1.8:8000/api/v1',
    );
    if (!url.endsWith('/api/v1')) {
      url = url.endsWith('/') ? '${url}api/v1' : '$url/api/v1';
    }
    return url;
  }

  static final http.Client _client = http.Client();

  static Future<Map<String, String>> _getHeaders({bool requiresAuth = true}) async {
    final headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    };

    if (requiresAuth) {
      final token = await SecureStorage.getAccessToken();
      if (token != null && token.isNotEmpty) {
        headers['Authorization'] = 'Bearer $token';
      }
    }

    return headers;
  }

  static dynamic _processResponse(http.Response response) {
    if (response.statusCode >= 200 && response.statusCode < 300) {
      if (response.body.isEmpty) return null;
      try {
        return json.decode(response.body);
      } catch (_) {
        return response.body;
      }
    } else if (response.statusCode == 401 || response.statusCode == 403) {
      throw UnauthorizedException('Authentication failed or expired.');
    } else {
      String message = 'Server error occurred.';
      try {
        final errorBody = json.decode(response.body);
        message = errorBody['message'] ?? errorBody['error'] ?? message;
      } catch (_) {}
      throw ServerException(message, response.statusCode);
    }
  }
  
  static dynamic processResponseDirect(http.Response response) => _processResponse(response);

  static Future<dynamic> get(String endpoint, {bool requiresAuth = true}) async {
    try {
      final headers = await _getHeaders(requiresAuth: requiresAuth);
      final response = await _client
          .get(Uri.parse('$baseUrl$endpoint'), headers: headers)
          .timeout(const Duration(seconds: 15));
      return _processResponse(response);
    } on SocketException {
      throw NetworkException('No Internet connection');
    } on TimeoutException {
      throw NetworkException('Request timed out');
    }
  }

  static Future<dynamic> post(
    String endpoint, {
    Map<String, dynamic>? body,
    bool requiresAuth = true,
  }) async {
    try {
      final headers = await _getHeaders(requiresAuth: requiresAuth);
      final response = await _client
          .post(
            Uri.parse('$baseUrl$endpoint'),
            headers: headers,
            body: body != null ? json.encode(body) : null,
          )
          .timeout(const Duration(seconds: 15));
      return _processResponse(response);
    } on SocketException {
      throw NetworkException('No Internet connection');
    } on TimeoutException {
      throw NetworkException('Request timed out');
    }
  }

  static Future<dynamic> put(
    String endpoint, {
    Map<String, dynamic>? body,
    bool requiresAuth = true,
  }) async {
    try {
      final headers = await _getHeaders(requiresAuth: requiresAuth);
      final response = await _client
          .put(
            Uri.parse('$baseUrl$endpoint'),
            headers: headers,
            body: body != null ? json.encode(body) : null,
          )
          .timeout(const Duration(seconds: 15));
      return _processResponse(response);
    } on SocketException {
      throw NetworkException('No Internet connection');
    } on TimeoutException {
      throw NetworkException('Request timed out');
    }
  }

  static Future<dynamic> delete(String endpoint, {bool requiresAuth = true}) async {
    try {
      final headers = await _getHeaders(requiresAuth: requiresAuth);
      final response = await _client
          .delete(Uri.parse('$baseUrl$endpoint'), headers: headers)
          .timeout(const Duration(seconds: 15));
      return _processResponse(response);
    } on SocketException {
      throw NetworkException('No Internet connection');
    } on TimeoutException {
      throw NetworkException('Request timed out');
    }
  }

  static Future<dynamic> postFormUrlEncoded(
    String endpoint, {
    required Map<String, String> body,
    bool requiresAuth = false,
  }) async {
    try {
      final headers = await _getHeaders(requiresAuth: requiresAuth);
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      
      final response = await _client
          .post(
            Uri.parse('$baseUrl$endpoint'),
            headers: headers,
            body: body,
          )
          .timeout(const Duration(seconds: 15));
      return _processResponse(response);
    } on SocketException {
      throw NetworkException('No Internet connection');
    } on TimeoutException {
      throw NetworkException('Request timed out');
    }
  }
}
