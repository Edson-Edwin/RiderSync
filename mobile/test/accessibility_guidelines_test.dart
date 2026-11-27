import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/features/auth/presentation/sign_in_screen.dart';
import 'package:roadsync_mobile/screens/main_navigation_screen.dart';
import 'package:roadsync_mobile/screens/account_privacy_screen.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

void main() {
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    ApiClient.onSessionExpired = null;
    ApiClient.client = MockClient((request) async {
      final Object body;
      if (request.url.path.endsWith('/users/me')) {
        body = {
          'id': 'me',
          'full_name': 'Test Rider',
          'email': 'rider@example.com'
        };
      } else if (request.url.path.endsWith('/stats/me')) {
        body = {'total': 0, 'upcoming': 0, 'total_distance_km': 0};
      } else {
        body = [];
      }
      return http.Response(jsonEncode(body), 200);
    });
  });
  tearDown(() {
    ApiClient.client.close();
    ApiClient.onSessionExpired = null;
  });
  Future<void> host(WidgetTester tester, Widget child, double scale) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme,
            builder: (context, child) => MediaQuery(
                data: MediaQuery.of(context)
                    .copyWith(textScaler: TextScaler.linear(scale)),
                child: child!),
            home: child)));
    await tester.pumpAndSettle();
  }

  for (final scale in [1.0, 2.0]) {
    testWidgets(
        'login exposes labeled, readable Android touch targets at 320px / ${scale}x text',
        (tester) async {
      final semantics = tester.ensureSemantics();
      try {
        await host(tester, SignInScreen(onAuthSuccess: () {}), scale);
        await tester.ensureVisible(find.byTooltip('Show password'));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
        await expectLater(tester, meetsGuideline(textContrastGuideline));
        await tester.ensureVisible(find.text('Login to RiderSync'));
        await tester.pumpAndSettle();
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
        expect(tester.takeException(), isNull);
      } finally {
        semantics.dispose();
      }
    });
  }

  testWidgets('compact iPhone exposes account privacy controls with large text',
      (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      await host(tester, const AccountPrivacyScreen(), 2.0);
      for (final action in [
        'View account export',
        'Request account deletion',
        'Check deletion request status'
      ]) {
        final button = find.text(action);
        await tester.scrollUntilVisible(button.hitTestable(), 100,
            scrollable: find.byType(Scrollable).first);
        await tester.pumpAndSettle();
        await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        expect(tester.takeException(), isNull);
      }
    } finally {
      semantics.dispose();
    }
  }, variant: TargetPlatformVariant.only(TargetPlatform.iOS));

  testWidgets(
      'main phone navigation and ride actions have accessible labels and touch targets',
      (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      await host(tester, MainNavigationScreen(onLogout: () {}), 1.6);
      expect(find.text('Rides'), findsOneWidget);
      expect(find.text('Explore'), findsOneWidget);
      expect(find.text('Events'), findsOneWidget);
      expect(find.text('You'), findsOneWidget);
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      expect(tester.takeException(), isNull);
      await tester.tap(find.text('You'));
      await tester.pumpAndSettle();
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      expect(tester.takeException(), isNull);
    } finally {
      semantics.dispose();
    }
  });
}
