import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:roadsync_mobile/core/errors/exceptions.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/features/auth/domain/auth_provider.dart';
import 'package:roadsync_mobile/features/auth/repositories/auth_repository.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'old-access', 'refresh_token': 'old-refresh'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    ApiClient.onSessionExpired = null;
  });
  tearDown(() {
    ApiClient.client.close();
    ApiClient.onSessionExpired = null;
  });

  test(
      'local logout completes before a slow server and old revocation cannot clear a new login',
      () async {
    final pending = Completer<http.Response>();
    final entered = Completer<void>();
    final requests = <http.Request>[];
    ApiClient.client = MockClient((request) {
      requests.add(request);
      entered.complete();
      return pending.future;
    });
    // This deadline deliberately fails if logout waits for server completion.
    await AuthRepository().logout().timeout(const Duration(seconds: 1));
    await entered.future;
    expect(await SecureStorage.getAccessToken(), isNull);
    expect(await SecureStorage.getRefreshToken(), isNull);
    expect(requests.single.url.path, '/api/v1/auth/logout');
    expect(requests.single.headers['Authorization'], 'Bearer old-access');
    await SecureStorage.saveTokens(
        accessToken: 'new-access', refreshToken: 'new-refresh');
    pending.complete(http.Response('{}', 401));
    await Future<void>.delayed(Duration.zero);
    expect(await SecureStorage.getAccessToken(), 'new-access');
    expect(await SecureStorage.getRefreshToken(), 'new-refresh');
    expect(requests.length, 1); // No refresh/replay with the new account.
  });

  test(
      'offline logout clears auth state and account caches while preserving unrelated preferences',
      () async {
    SharedPreferences.setMockInitialValues({
      'cached_user_profile': 'old-profile',
      'cached_rides_page': 'old-rides',
      'cached_garage_list': 'old-garage',
      'preferred_locale': 'en',
    });
    final offline = Completer<http.Response>();
    ApiClient.client = MockClient((_) => offline.future);
    final container = ProviderContainer();
    addTearDown(container.dispose);
    final auth = container.read(authStateProvider.notifier);
    await Future<void>.delayed(Duration.zero);
    expect(container.read(authStateProvider), true);
    await auth.logout().timeout(const Duration(seconds: 1));
    expect(container.read(authStateProvider), false);
    expect(await SecureStorage.getAccessToken(), isNull);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('cached_user_profile'), isNull);
    expect(prefs.getString('cached_rides_page'), isNull);
    expect(prefs.getString('cached_garage_list'), isNull);
    expect(prefs.getString('preferred_locale'), 'en');
    offline.completeError(http.ClientException('Offline'));
    await Future<void>.delayed(Duration.zero);
    expect(container.read(authStateProvider), false);
  });

  test(
      'temporary refresh network failure keeps credentials for a later successful retry',
      () async {
    var refreshes = 0, expired = 0;
    ApiClient.onSessionExpired = () => expired++;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/auth/refresh')) {
        refreshes++;
        if (refreshes == 1) throw http.ClientException('Offline');
        return http.Response(
            '{"access_token":"renewed","refresh_token":"rotated"}', 200);
      }
      return request.headers['Authorization'] == 'Bearer renewed'
          ? http.Response('{"id":"me"}', 200)
          : http.Response('{}', 401);
    });
    await expectLater(
        ApiClient.get('/users/me'), throwsA(isA<NetworkException>()));
    expect(expired, 0);
    expect(await SecureStorage.getAccessToken(), 'old-access');
    expect(await SecureStorage.getRefreshToken(), 'old-refresh');
    expect((await ApiClient.get('/users/me'))['id'], 'me');
    expect(refreshes, 2);
    expect(await SecureStorage.getRefreshToken(), 'rotated');
    expect(expired, 0);
  });

  test('refresh completed after logout cannot restore removed credentials',
      () async {
    final refresh = Completer<http.Response>();
    final entered = Completer<void>();
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/auth/refresh')) {
        entered.complete();
        return refresh.future;
      }
      if (request.url.path.endsWith('/auth/logout')) {
        return http.Response('{}', 200);
      }
      return http.Response('{}', 401);
    });
    final request = ApiClient.get('/users/me');
    final rejected =
        expectLater(request, throwsA(isA<UnauthorizedException>()));
    await entered.future;
    await AuthRepository().logout();
    refresh.complete(http.Response(
        '{"access_token":"late","refresh_token":"late-refresh"}', 200));
    await rejected;
    expect(await SecureStorage.getAccessToken(), isNull);
    expect(await SecureStorage.getRefreshToken(), isNull);
  });
}
