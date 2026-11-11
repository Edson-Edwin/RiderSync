import 'package:flutter/material.dart';
import '../../../../theme/app_theme.dart';
import '../../../../widgets/app_ui.dart';

class AuthScaffold extends StatelessWidget {
  final Widget child;
  const AuthScaffold({super.key, required this.child});
  @override
  Widget build(BuildContext context) => Scaffold(
      backgroundColor: Colors.white,
      body: SafeArea(
          child: Center(
              child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 480),
                  child: SingleChildScrollView(
                      padding: const EdgeInsets.all(28),
                      child: Theme(
                          data: Theme.of(context).copyWith(
                            inputDecorationTheme: Theme.of(context)
                                .inputDecorationTheme
                                .copyWith(
                                  fillColor: const Color(0xFFF4F4F5),
                                  border: OutlineInputBorder(
                                      borderRadius: BorderRadius.circular(30),
                                      borderSide: const BorderSide(
                                          color: AppTheme.border)),
                                  enabledBorder: OutlineInputBorder(
                                      borderRadius: BorderRadius.circular(30),
                                      borderSide: const BorderSide(
                                          color: AppTheme.border)),
                                  focusedBorder: OutlineInputBorder(
                                      borderRadius: BorderRadius.circular(30),
                                      borderSide: const BorderSide(
                                          color: AppTheme.ink)),
                                ),
                            filledButtonTheme: FilledButtonThemeData(
                                style: FilledButton.styleFrom(
                                    backgroundColor: Colors.black,
                                    foregroundColor: Colors.white,
                                    minimumSize: const Size(48, 52),
                                    shape: const StadiumBorder())),
                          ),
                          child: Entrance(
                              child: Column(
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                Align(
                                    alignment: Alignment.centerLeft,
                                    child: ClipRect(
                                        child: Align(
                                      alignment: Alignment.center,
                                      heightFactor: .38,
                                      widthFactor: .8,
                                      child: Image.asset(
                                          'assets/brand/logo.png',
                                          width: 140,
                                          height: 140,
                                          semanticLabel: 'RiderSync'),
                                    ))),
                                const SizedBox(height: 36),
                                child,
                                const SizedBox(height: 28),
                                const Text('RiderSync · Plan. Ride. Connect.',
                                    textAlign: TextAlign.center,
                                    style: TextStyle(
                                        fontSize: 10,
                                        fontWeight: FontWeight.w600,
                                        letterSpacing: .2,
                                        color: AppTheme.muted)),
                              ]))))))));
}
