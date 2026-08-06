import 'package:flutter/material.dart';
import 'map_explorer_screen.dart';
import 'rides_screen.dart';
import 'garage_screen.dart';
import 'emergency_sos_screen.dart';
import 'profile_screen.dart';
import '../theme/app_theme.dart';

class MainNavigationScreen extends StatefulWidget {
  final VoidCallback onLogout;

  const MainNavigationScreen({super.key, required this.onLogout});

  @override
  State<MainNavigationScreen> createState() => _MainNavigationScreenState();
}

class _MainNavigationScreenState extends State<MainNavigationScreen> {
  int _currentIndex = 0;
  bool _isBottomBarVisible = true;

  late final List<Widget> _screens;

  @override
  void initState() {
    super.initState();
    _screens = [
      MapExplorerScreen(
        onToggleBottomBarVisibility: (visible) {
          if (mounted && _isBottomBarVisible != visible) {
            setState(() {
              _isBottomBarVisible = visible;
            });
          }
        },
      ),
      const RidesScreen(),
      const GarageScreen(),
      const EmergencySosScreen(),
      ProfileScreen(onLogout: widget.onLogout),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final bool showNav = _currentIndex != 0 || _isBottomBarVisible;

    return Scaffold(
      extendBody: true,
      body: IndexedStack(
        index: _currentIndex,
        children: _screens,
      ),
      bottomNavigationBar: AnimatedSlide(
        duration: const Duration(milliseconds: 300),
        curve: Curves.easeInOut,
        offset: showNav ? Offset.zero : const Offset(0, 2),
        child: AnimatedOpacity(
          duration: const Duration(milliseconds: 250),
          opacity: showNav ? 1.0 : 0.0,
          child: Container(
            margin: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: BoxDecoration(
              color: AppTheme.cardDark,
              borderRadius: BorderRadius.circular(28),
              boxShadow: const [
                BoxShadow(
                  color: Colors.black45,
                  blurRadius: 16,
                  offset: Offset(0, 6),
                ),
              ],
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(28),
              child: BottomNavigationBar(
                backgroundColor: AppTheme.cardDark,
                elevation: 0,
                currentIndex: _currentIndex,
                onTap: (index) {
                  setState(() {
                    _currentIndex = index;
                  });
                },
                selectedItemColor: AppTheme.primaryTeal,
                unselectedItemColor: Colors.grey,
                items: const [
                  BottomNavigationBarItem(
                    icon: Icon(Icons.map_outlined),
                    activeIcon: Icon(Icons.map, color: AppTheme.primaryTeal),
                    label: 'Map',
                  ),
                  BottomNavigationBarItem(
                    icon: Icon(Icons.explore_outlined),
                    activeIcon: Icon(Icons.explore, color: AppTheme.primaryTeal),
                    label: 'Rides',
                  ),
                  BottomNavigationBarItem(
                    icon: Icon(Icons.two_wheeler_outlined),
                    activeIcon: Icon(Icons.two_wheeler, color: AppTheme.primaryTeal),
                    label: 'Garage',
                  ),
                  BottomNavigationBarItem(
                    icon: Icon(Icons.emergency_outlined),
                    activeIcon: Icon(Icons.emergency, color: AppTheme.accentCrimson),
                    label: 'SOS',
                  ),
                  BottomNavigationBarItem(
                    icon: Icon(Icons.person_outline),
                    activeIcon: Icon(Icons.person, color: AppTheme.primaryTeal),
                    label: 'Profile',
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
