import 'package:flutter/material.dart';

/// Mirrors the web's neutral controls and the RidesView dashboard tokens.
class AppTheme {
  static const brandEmerald = Color(0xFF10B981);
  static const surfaceSubtle = Color(0xFFF4F5F8);
  static const ink = Color(0xFF17171A);
  static const muted = Color(0xFF69707D);
  static const background = Color(0xFFEEF0F3);
  static const rideCanvas = Color(0xFFF7F7F8);
  static const border = Color(0xFFE7E8EB);
  static const primaryTeal = Color(0xFF1F6B57);
  static const darkTeal = Color(0xFF1D232D);
  static const lightTeal = Color(0xFFEEF7F3);
  static const lime = Color(0xFFD1FAE5);
  static const accentAmber = Color(0xFFF59E0B);
  static const accentCrimson = Color(0xFFB91C1C);
  static const accentGreen = primaryTeal;
  static const bgDark = background;
  static const cardDark = Colors.white;

  static ThemeData get lightTheme {
    final scheme =
        ColorScheme.fromSeed(seedColor: ink, brightness: Brightness.light)
            .copyWith(
      primary: ink,
      onPrimary: Colors.white,
      surface: Colors.white,
      onSurface: ink,
      secondary: primaryTeal,
      onSecondary: Colors.white,
      primaryContainer: surfaceSubtle,
      onPrimaryContainer: ink,
      secondaryContainer: surfaceSubtle,
      onSecondaryContainer: ink,
      onSurfaceVariant: muted,
      outline: border,
      error: accentCrimson,
      surfaceTint: Colors.transparent,
    );
    const headingFont = 'PlusJakartaSans';
    return ThemeData(
      useMaterial3: true,
      fontFamily: 'Inter',
      colorScheme: scheme,
      scaffoldBackgroundColor: background,
      textTheme: const TextTheme(
        displaySmall: TextStyle(
            fontFamily: headingFont,
            fontSize: 32,
            height: 1.12,
            fontWeight: FontWeight.w700,
            letterSpacing: -1.4,
            color: ink),
        headlineMedium: TextStyle(
            fontFamily: headingFont,
            fontSize: 28,
            height: 1.2,
            fontWeight: FontWeight.w700,
            letterSpacing: -1,
            color: ink),
        titleLarge: TextStyle(
            fontFamily: headingFont,
            fontSize: 20,
            fontWeight: FontWeight.w700,
            letterSpacing: -.6,
            color: ink),
        titleMedium:
            TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: ink),
        bodyLarge: TextStyle(fontSize: 15, height: 1.5, color: ink),
        bodyMedium: TextStyle(fontSize: 14, height: 1.45, color: ink),
        bodySmall: TextStyle(fontSize: 12, height: 1.4, color: muted),
      ),
      appBarTheme: const AppBarTheme(
          backgroundColor: Colors.white,
          foregroundColor: ink,
          surfaceTintColor: Colors.transparent,
          centerTitle: false,
          elevation: 0,
          titleTextStyle: TextStyle(
              fontFamily: headingFont,
              fontSize: 18,
              fontWeight: FontWeight.w700,
              color: ink)),
      cardTheme: CardThemeData(
          color: Colors.white,
          elevation: 0,
          margin: EdgeInsets.zero,
          shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(15),
              side: const BorderSide(color: border))),
      dividerTheme: const DividerThemeData(color: border, thickness: 1),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: Colors.white,
        indicatorColor: const Color(0xFFF1F2F4),
        height: 68,
        surfaceTintColor: Colors.transparent,
        iconTheme: WidgetStateProperty.resolveWith((states) => IconThemeData(
            color: states.contains(WidgetState.selected) ? ink : muted,
            size: 22)),
        labelTextStyle: WidgetStateProperty.resolveWith((states) => TextStyle(
            fontFamily: 'Inter',
            fontSize: 11,
            color: states.contains(WidgetState.selected) ? ink : muted,
            fontWeight: states.contains(WidgetState.selected)
                ? FontWeight.w600
                : FontWeight.w500)),
      ),
      filledButtonTheme: FilledButtonThemeData(
          style: FilledButton.styleFrom(
              backgroundColor: darkTeal,
              foregroundColor: Colors.white,
              minimumSize: const Size(48, 48),
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
              textStyle: const TextStyle(
                  fontFamily: 'Inter',
                  fontSize: 13,
                  fontWeight: FontWeight.w600),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(9)))),
      elevatedButtonTheme: ElevatedButtonThemeData(
          style: ElevatedButton.styleFrom(
              backgroundColor: darkTeal,
              foregroundColor: Colors.white,
              elevation: 0,
              minimumSize: const Size(48, 48),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(9)))),
      outlinedButtonTheme: OutlinedButtonThemeData(
          style: OutlinedButton.styleFrom(
              foregroundColor: ink,
              backgroundColor: Colors.white,
              minimumSize: const Size(48, 48),
              side: const BorderSide(color: border),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(9)))),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Colors.white,
        hintStyle:
            const TextStyle(fontFamily: 'Inter', fontSize: 13, color: muted),
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
            borderRadius: BorderRadius.circular(10),
            borderSide: const BorderSide(color: border)),
        enabledBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(10),
            borderSide: const BorderSide(color: border)),
        focusedBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(10),
            borderSide: const BorderSide(color: Color(0xFF9297A1), width: 1.5)),
      ),
      textButtonTheme: TextButtonThemeData(
          style: TextButton.styleFrom(
              foregroundColor: ink, minimumSize: const Size(48, 48))),
      iconButtonTheme: IconButtonThemeData(
          style: IconButton.styleFrom(
              foregroundColor: ink, minimumSize: const Size(48, 48))),
      progressIndicatorTheme: const ProgressIndicatorThemeData(color: ink),
      snackBarTheme: SnackBarThemeData(
          behavior: SnackBarBehavior.floating,
          backgroundColor: ink,
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(10))),
      bottomSheetTheme: const BottomSheetThemeData(
          backgroundColor: Colors.white,
          showDragHandle: true,
          modalBackgroundColor: Colors.white),
      chipTheme: ChipThemeData(
          backgroundColor: Colors.white,
          selectedColor: surfaceSubtle,
          labelStyle: const TextStyle(
              fontFamily: 'Inter',
              color: ink,
              fontWeight: FontWeight.w600,
              fontSize: 12),
          checkmarkColor: ink,
          side: const BorderSide(color: border),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(9))),
    );
  }

  static ThemeData get darkTheme => lightTheme;
}
