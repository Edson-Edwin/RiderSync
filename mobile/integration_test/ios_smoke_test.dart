import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import '../test_support/iphone_offline_journey.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets(
      'iOS Keychain persists the offline stop and isolates the next account',
      (tester) async {
    expect(Platform.isIOS && const bool.fromEnvironment('RIDERSYNC_IOS_QA'),
        isTrue,
        reason: 'Run through the disposable iOS simulator QA target.');
    await iphoneOfflineJourney(tester);
  });
}
