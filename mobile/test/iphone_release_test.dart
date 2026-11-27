import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:flutter/services.dart';
import '../test_support/iphone_offline_journey.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
      'fresh installation clears residual Keychain records, upgrade preserves login',
      () async {
    FlutterSecureStorage.setMockInitialValues({
      'access_token': 'old-account',
      'refresh_token': 'old-refresh',
      'ridersync_pack_v1_private': 'saved',
      'push_v1_staging': 'old-owner',
    });
    var initialized = false;
    const channel = MethodChannel('io.ridersync.mobile/installation');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'isInitialized') return initialized;
      expect(call.method, 'markInitialized');
      initialized = true;
      return null;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await SecureStorage.prepareIosInstallation();
    expect(await const FlutterSecureStorage().readAll(), isEmpty);
    await SecureStorage.saveTokens(accessToken: 'current-account');
    await SecureStorage.prepareIosInstallation();
    expect(await SecureStorage.getAccessToken(), 'current-account');
  });
  testWidgets('offline pack journey with a simulated transport and large type',
      (tester) async {
    FlutterSecureStorage.setMockInitialValues({});
    tester.platformDispatcher.textScaleFactorTestValue = 3.2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await iphoneOfflineJourney(tester);
  });
}
