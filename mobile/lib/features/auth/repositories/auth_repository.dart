import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../../core/network/api_client.dart';
import '../../../../core/storage/secure_storage.dart';

final authRepositoryProvider =
    Provider<AuthRepository>((ref) => AuthRepository());

class AuthRepository {
  Future<void> login(String email, String password, {String? code}) async {
    final response = await ApiClient.post(
      '/auth/login',
      body: {
        'email': email,
        'password': password,
        if (code != null && code.isNotEmpty) 'code': code
      },
      requiresAuth: false,
    );

    final accessToken = response['access_token'];
    final refreshToken = response['refresh_token'];

    await SecureStorage.saveTokens(
      accessToken: accessToken,
      refreshToken: refreshToken,
    );
  }

  Future<void> register({
    required String email,
    required String password,
    required String fullName,
    required String username,
  }) async {
    await ApiClient.post(
      '/auth/register',
      body: {
        'email': email,
        'password': password,
        'full_name': fullName,
        'username': username,
      },
      requiresAuth: false,
    );
  }

  Future<void> verifyOtp(String email, String otp) async {
    final response = await ApiClient.post(
      '/auth/verify-otp',
      body: {
        'email': email,
        'otp': otp,
      },
      requiresAuth: false,
    );

    // Automatically log the user in after OTP verification if backend returns token
    if (response != null && response['access_token'] != null) {
      await SecureStorage.saveTokens(
        accessToken: response['access_token'],
        refreshToken: response['refresh_token'],
      );
    }
  }

  Future<void> resendOtp(String email) async {
    await ApiClient.post(
      '/auth/resend-otp',
      body: {'email': email},
      requiresAuth: false,
    );
  }

  Future<void> logout() async {
    final token = await SecureStorage.getAccessToken();
    // Signing out locally must not wait for an unavailable server. Capture
    // the old credential so a late revocation never uses a new account.
    await SecureStorage.clearTokens();
    if (token != null && token.isNotEmpty) unawaited(_revoke(token));
  }

  Future<void> _revoke(String token) async {
    try {
      await ApiClient.post('/auth/logout',
          requiresAuth: false, headers: {'Authorization': 'Bearer $token'});
    } catch (_) {
      // Local credentials are already gone; revocation is best effort offline.
    }
  }
}
