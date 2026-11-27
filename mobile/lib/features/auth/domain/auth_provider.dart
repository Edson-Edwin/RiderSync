import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../../services/live_tracking_controller.dart';
import '../../../../services/firebase_ride_push.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../repositories/auth_repository.dart';
import '../../../../core/storage/secure_storage.dart';
import '../../../../core/network/api_client.dart';
import '../../../../providers/app_providers.dart';

final authReadyProvider = StateProvider<bool>((ref) => false);
final authStateProvider = StateNotifierProvider<AuthNotifier, bool>(
    (ref) => AuthNotifier(ref, ref.watch(authRepositoryProvider)));

class AuthNotifier extends StateNotifier<bool> {
  final Ref _ref;
  final AuthRepository _repository;
  AuthNotifier(this._ref, this._repository) : super(false) {
    ApiClient.onSessionExpired = _expire;
    _restore();
  }
  Future<void> _prepareStorage() async {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS) {
      await SecureStorage.prepareIosInstallation();
    }
  }

  Future<void> _restore() async {
    try {
      await _prepareStorage();
      final token = await SecureStorage.getAccessToken();
      if (mounted) state = token?.isNotEmpty == true;
    } catch (_) {
      if (mounted) state = false;
    } finally {
      if (mounted) _ref.read(authReadyProvider.notifier).state = true;
    }
  }

  void _resetData() {
    _ref.invalidate(userProfileProvider);
    _ref.invalidate(ridesProvider);
    _ref.invalidate(dashboardStatsProvider);
    _ref.invalidate(garageProvider);
    _ref.invalidate(rideViewProvider);
  }

  void _expire() {
    if (mounted) {
      unawaited(rideUpdatePush
          .disable(expired: true)
          .then<void>((_) {}, onError: (Object _, StackTrace __) {}));
      unawaited(_ref.read(liveTrackingProvider).stop());
      state = false;
      _resetData();
    }
  }

  Future<void> login(String email, String password, {String? code}) async {
    await _prepareStorage();
    await _repository.login(email, password, code: code);
    if (mounted) {
      _resetData();
      state = true;
    }
  }

  Future<void> register(
          {required String email,
          required String password,
          required String fullName,
          required String username}) =>
      _repository.register(
          email: email,
          password: password,
          fullName: fullName,
          username: username);
  Future<void> verifyOtp(String email, String otp) async {
    await _prepareStorage();
    await _repository.verifyOtp(email, otp);
    if (await SecureStorage.getAccessToken() != null && mounted) {
      _resetData();
      state = true;
    }
  }

  Future<void> resendOtp(String email) => _repository.resendOtp(email);
  Future<void> logout() async {
    try {
      await rideUpdatePush.disable();
    } catch (_) {}
    await _repository.logout();
    _expire();
    final prefs = await SharedPreferences.getInstance();
    for (final key in [
      'cached_user_profile',
      'cached_rides_page',
      'cached_garage_list'
    ]) {
      await prefs.remove(key);
    }
  }

  @override
  void dispose() {
    ApiClient.onSessionExpired = null;
    super.dispose();
  }
}
