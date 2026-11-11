import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';
import 'package:roadsync_mobile/widgets/place_picker.dart';

void main() {
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test'});
    ApiClient.setBaseUrl('http://localhost');
  });
  tearDown(() => ApiClient.client.close());

  testWidgets('place search fits a small keyboard viewport and retries errors',
      (tester) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var attempts = 0;
    ApiClient.client = MockClient((request) async {
      attempts++;
      return attempts == 1
          ? http.Response('{"message":"Search is offline"}', 503)
          : http.Response('{"results":[]}', 200);
    });
    await tester.pumpWidget(MaterialApp(
        theme: AppTheme.lightTheme,
        home: const Scaffold(
            body: MediaQuery(
                data: MediaQueryData(
                    size: Size(320, 568),
                    viewInsets: EdgeInsets.only(bottom: 260),
                    textScaler: TextScaler.linear(1.3)),
                child: PlacePicker(title: 'Choose a place')))));
    await tester.enterText(find.byType(TextField), 'unmatched town');
    await tester.pump(const Duration(milliseconds: 500));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.ensureVisible(find.text('Retry search'));
    await tester.tap(find.text('Retry search'));
    await tester.pump(const Duration(milliseconds: 500));
    await tester.pumpAndSettle();
    expect(attempts, 2);
    expect(find.text('No places found'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
