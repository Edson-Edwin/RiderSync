import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'features/auth/presentation/sign_in_screen.dart';
import 'core/storage/secure_storage.dart';
import 'screens/main_navigation_screen.dart';
import 'screens/club_tools/tool_page.dart' show toolRouteObserver;
import 'screens/family_sharing_screen.dart';
import 'features/auth/domain/auth_provider.dart';
import 'theme/app_theme.dart';
import 'services/ride_voice.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const ProviderScope(child: RiderSyncApp()));
}

final _sessionGeneration =
    StreamProvider<int>((ref) => SecureStorage.sessionChanges);

class RiderSyncApp extends ConsumerWidget {
  const RiderSyncApp({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final generation = ref.watch(_sessionGeneration).valueOrNull ??
        SecureStorage.sessionGeneration;
    final authenticated = ref.watch(authStateProvider);
    final ready = ref.watch(authReadyProvider);
    return MaterialApp(
        title: 'RiderSync',
        navigatorObservers: authenticated
            ? [familyRouteObserver, rideVoiceRouteObserver, toolRouteObserver]
            : const [],
        debugShowCheckedModeBanner: false,
        theme: AppTheme.lightTheme,
        // Remove private routes and their dialogs even for signed-in to signed-in switches.
        key: ValueKey((authenticated, generation)),
        home: !ready
            ? const Scaffold(body: Center(child: CircularProgressIndicator()))
            : authenticated
                ? MainNavigationScreen(
                    onLogout: () =>
                        ref.read(authStateProvider.notifier).logout())
                : SignInScreen(onAuthSuccess: () {}));
  }
}
