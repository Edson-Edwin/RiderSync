import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/features/auth/domain/auth_provider.dart';
import 'package:roadsync_mobile/features/auth/presentation/otp_verification_screen.dart';
import 'package:roadsync_mobile/features/auth/presentation/sign_in_screen.dart';
import 'package:roadsync_mobile/features/auth/presentation/sign_up_screen.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  http.Response reply(Object value, [int status = 200]) =>
      http.Response(jsonEncode(value), status);
  // Successful authentication invalidates account providers. Serve those
  // normal reloads separately so auth counts cover only auth mutations.
  http.Client authClient(
          Future<http.Response> Function(http.Request) handleAuth) =>
      MockClient((request) async {
        if (request.url.path.startsWith('/api/v1/auth/')) {
          return handleAuth(request);
        }
        switch (request.url.path) {
          case '/api/v1/users/me':
            return reply({'id': 'me', 'email': 'rider@example.com'});
          case '/api/v1/rides/stats/me':
            return reply({'total': 0, 'upcoming': 0, 'total_distance_km': 0});
          case '/api/v1/rides':
          case '/api/v1/users/me/motorcycles':
            return reply([]);
          default:
            throw StateError('Unexpected account reload: ${request.url.path}');
        }
      });
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    ApiClient.onSessionExpired = null;
  });
  tearDown(() {
    ApiClient.client.close();
    ApiClient.onSessionExpired = null;
  });
  Future<void> host(WidgetTester tester, Widget child) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(theme: AppTheme.lightTheme, home: child)));
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, String text) async {
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text(text));
    await tester.pumpAndSettle();
    await tester.tap(find.text(text));
    await tester.pumpAndSettle();
  }

  Future<void> enter(WidgetTester tester, String label, String value) async {
    final field = find.widgetWithText(TextFormField, label);
    await tester.ensureVisible(field);
    await tester.pumpAndSettle();
    await tester.enterText(field, value);
  }

  testWidgets('registration verifies email before storing a signed-in session',
      (tester) async {
    var signedIn = 0;
    final requests = <String>[];
    ApiClient.client = authClient((request) async {
      requests.add(request.url.path);
      expect(request.headers.containsKey('Authorization'), false);
      if (request.url.path.endsWith('/register')) {
        expect(jsonDecode(request.body), {
          'email': 'rider@example.com',
          'password': 'new-password',
          'full_name': "José D'Souza",
          'username': 'rider@example.com'
        });
        return reply({'message': 'Verification sent'});
      }
      expect(request.url.path, '/api/v1/auth/verify-otp');
      expect(jsonDecode(request.body),
          {'email': 'rider@example.com', 'otp': '123456'});
      return reply({
        'access_token': 'verified-access',
        'refresh_token': 'verified-refresh'
      });
    });
    await host(tester, SignUpScreen(onAuthSuccess: () => signedIn++));
    await enter(tester, 'Full name', " José D'Souza ");
    await enter(tester, 'Email address', ' rider@example.com ');
    await enter(tester, 'Password', 'new-password');
    await tap(tester, 'Create account');
    expect(find.text('Check your inbox.'), findsOneWidget);
    expect(await SecureStorage.getAccessToken(), isNull);
    expect(signedIn, 0);
    await tester.enterText(find.byType(TextField), '123456');
    await tap(tester, 'Verify email');
    expect(await SecureStorage.getAccessToken(), 'verified-access');
    expect(await SecureStorage.getRefreshToken(), 'verified-refresh');
    expect(signedIn, 1);
    expect(requests, ['/api/v1/auth/register', '/api/v1/auth/verify-otp']);
    final container = ProviderScope.containerOf(
        tester.element(find.byType(OtpVerificationScreen)));
    expect(container.read(authStateProvider), true);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('duplicate registration keeps entered details and never signs in',
      (tester) async {
    var signedIn = 0;
    ApiClient.client = authClient(
        (_) async => reply({'message': 'Email is already registered'}, 409));
    await host(tester, SignUpScreen(onAuthSuccess: () => signedIn++));
    await enter(tester, 'Full name', 'Test Rider');
    await enter(tester, 'Email address', 'rider@example.com');
    await enter(tester, 'Password', 'new-password');
    await tap(tester, 'Create account');
    expect(find.textContaining('Email is already registered'), findsOneWidget);
    expect(find.text('rider@example.com'), findsOneWidget);
    expect(find.byType(OtpVerificationScreen), findsNothing);
    expect(await SecureStorage.getAccessToken(), isNull);
    expect(signedIn, 0);
  });

  testWidgets(
      'OTP rejects short input locally and successful resend clears old errors',
      (tester) async {
    final paths = <String>[];
    ApiClient.client = authClient((request) async {
      paths.add(request.url.path);
      expect(jsonDecode(request.body)['email'], 'rider@example.com');
      return request.url.path.endsWith('/verify-otp')
          ? reply({'message': 'Invalid verification code'}, 400)
          : reply({'message': 'Verification sent'});
    });
    await host(
        tester,
        OtpVerificationScreen(
            email: 'rider@example.com', onAuthSuccess: () {}));
    await tester.enterText(find.byType(TextField), '123');
    await tap(tester, 'Verify email');
    expect(paths, isEmpty);
    expect(
        find.text('Enter the 6-digit code from your email.'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '123456');
    await tap(tester, 'Verify email');
    expect(find.textContaining('Invalid verification code'), findsOneWidget);
    final coolingDown = find.ancestor(
        of: find.textContaining('Resend code in '),
        matching: find.byType(TextButton));
    expect(tester.widget<TextButton>(coolingDown).onPressed, isNull);
    await tester.pump(const Duration(seconds: 61));
    await tester.pumpAndSettle();
    await tap(tester, 'Resend code');
    expect(paths, ['/api/v1/auth/verify-otp', '/api/v1/auth/resend-otp']);
    expect(find.textContaining('Invalid verification code'), findsNothing);
    expect(find.text('A new code is on its way.'), findsOneWidget);
    expect(
        tester
            .widget<TextButton>(find.ancestor(
                of: find.textContaining('Resend code in '),
                matching: find.byType(TextButton)))
            .onPressed,
        isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      'repeated OTP keyboard submissions create one request while verification is pending',
      (tester) async {
    final pending = Completer<http.Response>();
    var requests = 0, signedIn = 0;
    ApiClient.client = authClient((_) {
      requests++;
      return pending.future;
    });
    await host(
        tester,
        OtpVerificationScreen(
            email: 'rider@example.com', onAuthSuccess: () => signedIn++));
    await tester.enterText(find.byType(TextField), '123456');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pump();
    // Invoke the same keyboard submission callback before the server responds.
    tester.widget<TextField>(find.byType(TextField)).onSubmitted!('123456');
    await tester.pump();
    expect(requests, 1);
    pending.complete(
        reply({'access_token': 'access', 'refresh_token': 'refresh'}));
    await tester.pumpAndSettle();
    expect(signedIn, 1);
    expect(requests, 1);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
      '2FA challenge reveals code input and sends recovery code only on retry',
      (tester) async {
    final attempts = <Map<String, dynamic>>[];
    var signedIn = 0;
    ApiClient.client = authClient((request) async {
      expect(request.url.path, '/api/v1/auth/login');
      attempts.add(jsonDecode(request.body) as Map<String, dynamic>);
      if (attempts.length == 1) {
        return reply({
          'message':
              'Enter a fresh authenticator code or an unused recovery code'
        }, 403);
      }
      return reply(
          {'access_token': '2fa-access', 'refresh_token': '2fa-refresh'});
    });
    await host(tester, SignInScreen(onAuthSuccess: () => signedIn++));
    expect(find.widgetWithText(TextFormField, 'Authenticator or recovery code'),
        findsNothing);
    await enter(tester, 'Email address', 'rider@example.com');
    await enter(tester, 'Password', 'existing-password');
    await tap(tester, 'Login to RiderSync');
    expect(signedIn, 0);
    expect(await SecureStorage.getAccessToken(), isNull);
    expect(attempts.single.containsKey('code'), false);
    await enter(tester, 'Authenticator or recovery code', ' recovery-123 ');
    await tap(tester, 'Login to RiderSync');
    expect(attempts.last['code'], 'recovery-123');
    expect(attempts.last['email'], 'rider@example.com');
    expect(attempts.last['password'], 'existing-password');
    expect(signedIn, 1);
    expect(await SecureStorage.getAccessToken(), '2fa-access');
  });

  testWidgets(
      'offline login preserves form and can recover without duplicate submission',
      (tester) async {
    var attempts = 0, signedIn = 0;
    ApiClient.client = authClient((request) async {
      attempts++;
      if (attempts == 1) throw http.ClientException('Offline');
      expect(jsonDecode(request.body)['email'], 'rider@example.com');
      return reply({'access_token': 'access', 'refresh_token': 'refresh'});
    });
    await host(tester, SignInScreen(onAuthSuccess: () => signedIn++));
    await enter(tester, 'Email address', 'rider@example.com');
    await enter(tester, 'Password', 'existing-password');
    await tap(tester, 'Login to RiderSync');
    expect(
        find.text(
            'Cannot reach RiderSync. Check your connection and try again.'),
        findsOneWidget);
    expect(find.text('rider@example.com'), findsOneWidget);
    expect(signedIn, 0);
    await tap(tester, 'Login to RiderSync');
    expect(signedIn, 1);
    expect(attempts, 2);
  });

  testWidgets(
      'password reset validates new password, preserves failed token and returns to login after retry',
      (tester) async {
    var confirmations = 0;
    final paths = <String>[];
    ApiClient.client = authClient((request) async {
      expect(request.headers.containsKey('Authorization'), false);
      paths.add(request.url.path);
      if (request.url.path.endsWith('/password-reset-request')) {
        expect(jsonDecode(request.body), {'email': 'rider@example.com'});
        return reply({'message': 'Instructions sent if registered'});
      }
      expect(request.url.path, '/api/v1/auth/password-reset-confirm');
      confirmations++;
      if (confirmations == 1) {
        return reply({'message': 'Reset token expired'}, 400);
      }
      expect(jsonDecode(request.body),
          {'token': 'new-token', 'new_password': 'replacement-password'});
      return reply({'message': 'Password updated'});
    });
    await host(tester, SignInScreen(onAuthSuccess: () {}));
    await tap(tester, 'Forgot password?');
    await enter(tester, 'Email address', ' rider@example.com ');
    await tap(tester, 'Send reset instructions');
    expect(find.textContaining('If your email is registered'), findsOneWidget);
    await enter(tester, 'Reset token', 'expired-token');
    await enter(tester, 'New password', 'short');
    await tap(tester, 'Reset password');
    expect(confirmations, 0);
    await enter(tester, 'New password', 'replacement-password');
    await tap(tester, 'Reset password');
    expect(find.textContaining('Reset token expired'), findsOneWidget);
    expect(find.text('expired-token'), findsOneWidget);
    await enter(tester, 'Reset token', ' new-token ');
    await tap(tester, 'Reset password');
    expect(find.text('Login to RiderSync'), findsOneWidget);
    expect(confirmations, 2);
    expect(paths.length, 3);
    expect(await SecureStorage.getAccessToken(), isNull);
  });
}
