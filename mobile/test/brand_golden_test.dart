import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/features/auth/presentation/sign_in_screen.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';
import 'package:roadsync_mobile/widgets/ride_card.dart';

// Generate baselines with the CI-pinned Flutter revision on Linux, then review
// every PNG against the intended web branding before committing it. Updating
// goldens is a design change, not a way to bypass an unexplained pixel failure.
// Normal test runs compare pixels and never update the reference images.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const surface = ValueKey('brand-golden-surface');

  setUpAll(() async {
    // Test fonts otherwise default to Ahem. Load the same local font bytes and
    // family names as AppTheme/pubspec; never fetch fonts over the network.
    for (final entry in {
      'Inter': 'assets/fonts/Inter.ttf',
      'PlusJakartaSans': 'assets/fonts/PlusJakartaSans.ttf',
      'MaterialIcons': 'fonts/MaterialIcons-Regular.otf',
    }.entries) {
      final loader = FontLoader(entry.key)
        ..addFont(rootBundle.load(entry.value));
      await loader.load();
    }
  });

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
  });

  Future<void> host(WidgetTester tester, Widget child,
      {required Size size, double textScale = 1}) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(ProviderScope(
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        locale: const Locale('en', 'US'),
        theme: AppTheme.lightTheme.copyWith(platform: TargetPlatform.android),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: TextScaler.linear(textScale),
            padding: EdgeInsets.zero,
            viewPadding: EdgeInsets.zero,
            viewInsets: EdgeInsets.zero,
            disableAnimations: true,
            platformBrightness: Brightness.light,
          ),
          child: child!,
        ),
        home: RepaintBoundary(key: surface, child: child),
      ),
    ));
    await tester.pumpAndSettle();
  }

  for (final size in [const Size(390, 844), const Size(320, 568)]) {
    final dimensions = '${size.width.toInt()}x${size.height.toInt()}';
    testWidgets('web brand login pixels at $dimensions', (tester) async {
      await host(tester, SignInScreen(onAuthSuccess: () {}), size: size);
      // Asset decoding is asynchronous even without an HTTP request. Wait for
      // the actual logo so a blank-image frame can never become the baseline.
      await tester.runAsync(() async {
        await precacheImage(const AssetImage('assets/brand/logo.png'),
            tester.element(find.byType(SignInScreen)));
      });
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.text('Login'), findsOneWidget);
      expect(find.text('Login to RiderSync'), findsOneWidget);
      expect(find.byType(Image), findsOneWidget);
      await expectLater(find.byKey(surface),
          matchesGoldenFile('goldens/brand-login-$dimensions.png'));
    }, variant: TargetPlatformVariant.only(TargetPlatform.android));
  }

  testWidgets('web brand ride card pixels at 320px with 2x text',
      (tester) async {
    await host(
      tester,
      Scaffold(
        backgroundColor: AppTheme.rideCanvas,
        body: SingleChildScrollView(
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: RideCard(
              ride: RideModel(
                id: 'golden-ride',
                creatorId: 'golden-organizer',
                title: 'Sunday coast ride',
                status: 'ACTIVE',
                date: DateTime(2030, 4, 14, 7, 30),
                distanceMeters: 42000,
                durationSeconds: 5400,
                riderCount: 8,
                isPrivate: true,
                waypoints: [
                  WaypointModel(
                      order: 0,
                      name: 'Fort Kochi',
                      latitude: 9.9,
                      longitude: 76.2),
                  WaypointModel(
                      order: 1,
                      name: 'Cherai Beach',
                      latitude: 10.1,
                      longitude: 76.2),
                ],
              ),
              onTap: () {},
            ),
          ),
        ),
      ),
      size: const Size(320, 568),
      textScale: 2,
    );
    expect(tester.takeException(), isNull);
    expect(find.text('14 Apr · 07:30'), findsOneWidget);
    expect(find.text('Live ride'), findsOneWidget);
    expect(find.text('Private'), findsOneWidget);
    await expectLater(find.byKey(surface),
        matchesGoldenFile('goldens/brand-ride-card-320-text-2x.png'));
  }, variant: TargetPlatformVariant.only(TargetPlatform.android));
}
