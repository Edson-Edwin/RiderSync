import 'package:flutter/material.dart';
import '../../../../theme/app_theme.dart';
import '../../../../widgets/app_ui.dart';

class AuthScaffold extends StatelessWidget {
  final Widget child;
  const AuthScaffold({super.key, required this.child});
  @override
  Widget build(BuildContext context) => Scaffold(
      body: SafeArea(
          child: Center(
              child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 480),
                  child: SingleChildScrollView(
                      padding: const EdgeInsets.all(28),
                      child: Entrance(
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                            const Row(children: [
                              Icon(Icons.route_rounded,
                                  size: 30, color: AppTheme.primaryTeal),
                              SizedBox(width: 10),
                              Text('ridersync',
                                  style: TextStyle(
                                      fontSize: 22,
                                      fontWeight: FontWeight.w700,
                                      letterSpacing: -.8))
                            ]),
                            const SizedBox(height: 20),
                            const SizedBox(height: 90, child: RouteArtwork()),
                            const SizedBox(height: 20),
                            child,
                            const SizedBox(height: 28),
                            const Text('MORE ROADS. BETTER COMPANY.',
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w600,
                                    letterSpacing: 2,
                                    color: AppTheme.muted)),
                          ])))))));
}
