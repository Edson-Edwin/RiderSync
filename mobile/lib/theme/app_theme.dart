import 'package:flutter/material.dart';

class AppTheme {
  // Shared with frontend/src/index.css. The darker action emerald keeps
  // white button labels readable while brand accents use the web emerald.
  static const brandEmerald = Color(0xFF10B981);
  static const surfaceSubtle = Color(0xFFF4F5F8);
  static const ink = Color(0xFF09090B);
  static const muted = Color(0xFF52525B);
  static const background = Color(0xFFEEF0F3);
  static const border = Color(0xFFE1E3E8);
  static const primaryTeal = Color(0xFF047857);
  static const darkTeal = Color(0xFF064E3B);
  static const lightTeal = Color(0xFFD1FAE5);
  static const lime = Color(0xFF6EE7B7);
  static const accentAmber = Color(0xFF966018);
  static const accentCrimson = Color(0xFFB74035);
  static const accentGreen = primaryTeal;
  static const bgDark = background;
  static const cardDark = Colors.white;

  static ThemeData get lightTheme {
    final scheme = ColorScheme.fromSeed(
            seedColor: primaryTeal, brightness: Brightness.light)
        .copyWith(
            primary: primaryTeal,
            onPrimary: Colors.white,
            surface: Colors.white,
            onSurface: ink,
            secondary: brandEmerald,
            onSecondary: ink,
            primaryContainer: lightTeal,
            onPrimaryContainer: darkTeal,
            secondaryContainer: lightTeal,
            onSecondaryContainer: darkTeal,
            onSurfaceVariant: muted,
            outline: border,
            error: accentCrimson);
    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      scaffoldBackgroundColor: background,
      textTheme: const TextTheme(
        displaySmall: TextStyle(
            fontSize: 30,
            height: 1.12,
            fontWeight: FontWeight.w700,
            letterSpacing: -1.0,
            color: ink),
        headlineMedium: TextStyle(
            fontSize: 28,
            height: 1.2,
            fontWeight: FontWeight.w700,
            letterSpacing: -0.8,
            color: ink),
        titleLarge: TextStyle(
            fontSize: 21,
            fontWeight: FontWeight.w700,
            letterSpacing: -0.5,
            color: ink),
        titleMedium:
            TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: ink),
        bodyLarge: TextStyle(fontSize: 16, height: 1.5, color: ink),
        bodyMedium: TextStyle(fontSize: 14, height: 1.45, color: ink),
        bodySmall: TextStyle(fontSize: 12, height: 1.4, color: muted),
      ),
      appBarTheme: const AppBarTheme(
          backgroundColor: background,
          foregroundColor: ink,
          surfaceTintColor: Colors.transparent,
          centerTitle: false,
          elevation: 0),
      cardTheme: CardThemeData(
          color: Colors.white,
          elevation: 0,
          margin: EdgeInsets.zero,
          shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(20),
              side: const BorderSide(color: border))),
      dividerTheme: const DividerThemeData(color: border, thickness: 1),
      navigationBarTheme: NavigationBarThemeData(
          backgroundColor: Colors.white,
          indicatorColor: lightTeal,
          height: 72,
          surfaceTintColor: Colors.transparent,
          iconTheme: WidgetStateProperty.resolveWith((states) => IconThemeData(
              color: states.contains(WidgetState.selected) ? darkTeal : muted)),
          labelTextStyle: WidgetStateProperty.all(
              const TextStyle(fontSize: 12, fontWeight: FontWeight.w600))),
      filledButtonTheme: FilledButtonThemeData(
          style: FilledButton.styleFrom(
              minimumSize: const Size(48, 52),
              padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 14),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14)))),
      elevatedButtonTheme: ElevatedButtonThemeData(
          style: ElevatedButton.styleFrom(
              backgroundColor: primaryTeal,
              foregroundColor: Colors.white,
              elevation: 0,
              minimumSize: const Size(48, 52),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14)))),
      outlinedButtonTheme: OutlinedButtonThemeData(
          style: OutlinedButton.styleFrom(
              minimumSize: const Size(48, 48),
              side: const BorderSide(color: border),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14)))),
      inputDecorationTheme: InputDecorationTheme(
          filled: true,
          fillColor: Colors.white,
          contentPadding:
              const EdgeInsets.symmetric(horizontal: 18, vertical: 17),
          border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: const BorderSide(color: border)),
          enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: const BorderSide(color: border)),
          focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: const BorderSide(color: primaryTeal, width: 2))),
      textButtonTheme: TextButtonThemeData(
          style: TextButton.styleFrom(minimumSize: const Size(48, 48))),
      iconButtonTheme: IconButtonThemeData(
          style: IconButton.styleFrom(minimumSize: const Size(48, 48))),
      progressIndicatorTheme:
          const ProgressIndicatorThemeData(color: primaryTeal),
      snackBarTheme: SnackBarThemeData(
          behavior: SnackBarBehavior.floating,
          backgroundColor: ink,
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(14))),
      bottomSheetTheme: const BottomSheetThemeData(
          backgroundColor: background,
          showDragHandle: true,
          modalBackgroundColor: background),
      chipTheme: ChipThemeData(
          backgroundColor: Colors.white,
          selectedColor: lightTeal,
          labelStyle:
              const TextStyle(color: darkTeal, fontWeight: FontWeight.w600),
          checkmarkColor: darkTeal,
          side: const BorderSide(color: border),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(20))),
    );
  }

  static ThemeData get darkTheme => lightTheme;
}
