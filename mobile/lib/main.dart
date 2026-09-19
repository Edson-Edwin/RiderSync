import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'services/api_service.dart';
import 'features/auth/presentation/sign_in_screen.dart';
import 'screens/main_navigation_screen.dart';
import 'features/auth/domain/auth_provider.dart';

void main() {
  runApp(
    const ProviderScope(
      child: RiderSyncApp(),
    ),
  );
}

class RiderSyncApp extends ConsumerWidget {
  const RiderSyncApp({Key? key}) : super(key: key);

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final isAuth = ref.watch(authStateProvider);

    return MaterialApp(
      title: 'RiderSync',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        primarySwatch: Colors.grey,
        scaffoldBackgroundColor: Colors.black,
        brightness: Brightness.dark,
      ),
      home: () {
        if (isAuth) {
          return MainNavigationScreen(
            onLogout: () async {
              await ref.read(authStateProvider.notifier).logout();
            },
          );
        } else {
          return SignInScreen(
            onAuthSuccess: () {},
          );
        }
      }(),
    );
  }
}
