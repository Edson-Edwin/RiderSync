import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'theme/app_theme.dart';
import 'screens/main_navigation_screen.dart';
import 'screens/auth_screen.dart';
import 'services/api_service.dart';

void main() {
  runApp(
    const ProviderScope(
      child: RiderSyncApp(),
    ),
  );
}

class RiderSyncApp extends StatefulWidget {
  const RiderSyncApp({super.key});

  @override
  State<RiderSyncApp> createState() => _RiderSyncAppState();
}

class _RiderSyncAppState extends State<RiderSyncApp> {
  bool isLoading = true;
  bool isAuthenticated = false; // Default to unauthenticated until validated

  @override
  void initState() {
    super.initState();
    _checkAuthentication();
  }

  Future<void> _checkAuthentication() async {
    await ApiService.initToken();
    final isValid = await ApiService.validateToken();
    if (mounted) {
      setState(() {
        isAuthenticated = isValid;
        isLoading = false;
      });
    }
  }

  void _handleAuthSuccess() {
    setState(() {
      isAuthenticated = true;
    });
  }

  void _handleLogout() async {
    await ApiService.setAuthToken(null);
    setState(() {
      isAuthenticated = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'RiderSync Mobile',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.darkTheme,
      home: isLoading
          ? const Scaffold(
              body: Center(
                child: CircularProgressIndicator(),
              ),
            )
          : isAuthenticated
              ? MainNavigationScreen(onLogout: _handleLogout)
              : AuthScreen(onAuthSuccess: _handleAuthSuccess),
    );
  }
}
