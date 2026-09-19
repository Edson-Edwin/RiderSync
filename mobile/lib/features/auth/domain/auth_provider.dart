import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../data/auth_repository.dart';
import '../../../../core/storage/secure_storage.dart';

final authStateProvider = StateNotifierProvider<AuthNotifier, bool>((ref) {
  return AuthNotifier(ref.watch(authRepositoryProvider));
});

class AuthNotifier extends StateNotifier<bool> {
  final AuthRepository _repository;

  AuthNotifier(this._repository) : super(false) {
    _checkInitialAuth();
  }

  Future<void> _checkInitialAuth() async {
    final token = await SecureStorage.getAccessToken();
    if (token != null && token.isNotEmpty) {
      state = true;
    }
  }

  Future<void> login(String email, String password) async {
    await _repository.login(email, password);
    state = true;
  }

  Future<void> register({
    required String email,
    required String password,
    required String fullName,
    required String username,
  }) async {
    await _repository.register(
      email: email,
      password: password,
      fullName: fullName,
      username: username,
    );
  }

  Future<void> verifyOtp(String email, String otp) async {
    await _repository.verifyOtp(email, otp);
    // Double check if token was saved during verification
    final token = await SecureStorage.getAccessToken();
    if (token != null) {
      state = true;
    }
  }

  Future<void> resendOtp(String email) async {
    await _repository.resendOtp(email);
  }

  Future<void> logout() async {
    await _repository.logout();
    state = false;
  }
}
