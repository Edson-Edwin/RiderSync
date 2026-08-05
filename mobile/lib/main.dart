import 'package:flutter/material.dart';
import 'theme/app_theme.dart';
import 'screens/main_navigation_screen.dart';
import 'screens/auth_screen.dart';
import 'services/api_service.dart';

void main() {
  runApp(const RiderSyncApp());
}

class RiderSyncApp extends StatefulWidget {
  const RiderSyncApp({super.key});

  @override
  State<RiderSyncApp> createState() => _RiderSyncAppState();
}

class _RiderSyncAppState extends State<RiderSyncApp> {
  bool isAuthenticated = true; // Default to main app navigation

  void _handleAuthSuccess() {
    setState(() {
      isAuthenticated = true;
    });
  }

  void _handleLogout() {
    ApiService.setAuthToken(null);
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
      home: isAuthenticated
          ? MainNavigationScreen(onLogout: _handleLogout)
          : AuthScreen(onAuthSuccess: _handleAuthSuccess),
    );
  }
}
