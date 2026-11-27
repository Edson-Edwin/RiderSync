import 'dart:async';
import 'package:flutter/material.dart';
import '../core/storage/secure_storage.dart';
import '../services/firebase_ride_push.dart';
import '../services/ride_update_service.dart';
import '../widgets/app_ui.dart';
import 'ride_updates_screen.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../services/live_tracking_controller.dart';
import 'live_tracking_screen.dart';
import 'package:flutter/services.dart';
import 'map_explorer_screen.dart';
import 'rides_screen.dart';
import 'events_screen.dart';
import 'profile_screen.dart';
import '../theme/app_theme.dart';

class MainNavigationScreen extends ConsumerStatefulWidget {
  final VoidCallback onLogout;
  const MainNavigationScreen({super.key, required this.onLogout});
  @override
  ConsumerState<MainNavigationScreen> createState() =>
      _MainNavigationScreenState();
}

class _MainNavigationScreenState extends ConsumerState<MainNavigationScreen>
    with WidgetsBindingObserver {
  int _index = 0;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(rideUpdatePush.attach((id, opened) {
      if (!mounted) return;
      final account = SecureStorage.sessionGeneration;
      Future<void> open() async {
        if (!mounted || account != SecureStorage.sessionGeneration) return;
        try {
          await RideUpdates(id).get();
          if (mounted && account == SecureStorage.sessionGeneration)
            await Navigator.push(
                context,
                MaterialPageRoute(
                    builder: (_) => RideUpdatesScreen(rideId: id)));
        } catch (_) {
          if (mounted && account == SecureStorage.sessionGeneration)
            showMessage(
                context, 'This update is unavailable for this account.');
        }
      }

      if (opened) {
        unawaited(open());
      } else {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            content: const Text('A ride plan was updated.'),
            action: SnackBarAction(label: 'View updates', onPressed: open)));
      }
    }).catchError((Object _) {}));
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed)
      unawaited(rideUpdatePush.resume().catchError((Object _) {}));
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    rideUpdatePush.detach();
    super.dispose();
  }

  final Map<int, Widget> _pages = {};
  Widget _page(int i) => _pages.putIfAbsent(
      i,
      () => switch (i) {
            0 => const RidesScreen(),
            1 => const MapExplorerScreen(),
            2 => const EventsScreen(),
            _ => ProfileScreen(onLogout: widget.onLogout)
          });
  @override
  Widget build(BuildContext context) => Scaffold(
        body: Column(children: [
          if (ref.watch(liveTrackingProvider).displayedRide
              case final trackedRide?)
            SafeArea(
                bottom: false,
                child: Material(
                    color: AppTheme.lightTeal,
                    child: ListTile(
                        dense: true,
                        leading: const Icon(Icons.sensors),
                        title:
                            Text(ref.watch(liveTrackingProvider).sharingLabel),
                        subtitle: Text(trackedRide.title),
                        trailing: TextButton(
                            onPressed: () =>
                                ref.read(liveTrackingProvider).stop(),
                            child: const Text("Stop")),
                        onTap: () => Navigator.push(
                            context,
                            MaterialPageRoute(
                                builder: (_) =>
                                    LiveTrackingScreen(ride: trackedRide)))))),
          Expanded(
              child: IndexedStack(
                  index: _index,
                  children: List.generate(
                      4,
                      (i) => TickerMode(
                          enabled: i == _index,
                          child: i == _index || _pages.containsKey(i)
                              ? _page(i)
                              : const SizedBox.shrink()))))
        ]),
        bottomNavigationBar: Container(
            decoration: const BoxDecoration(
                border: Border(top: BorderSide(color: AppTheme.border))),
            child: NavigationBar(
                selectedIndex: _index,
                animationDuration: MediaQuery.disableAnimationsOf(context)
                    ? Duration.zero
                    : const Duration(milliseconds: 250),
                onDestinationSelected: (i) {
                  HapticFeedback.selectionClick();
                  setState(() => _index = i);
                },
                destinations: const [
                  NavigationDestination(
                      icon: Icon(Icons.route_outlined),
                      selectedIcon: Icon(Icons.route),
                      label: 'Rides'),
                  NavigationDestination(
                      icon: Icon(Icons.explore_outlined),
                      selectedIcon: Icon(Icons.explore),
                      label: 'Explore'),
                  NavigationDestination(
                      icon: Icon(Icons.event_outlined),
                      selectedIcon: Icon(Icons.event),
                      label: 'Events'),
                  NavigationDestination(
                      icon: Icon(Icons.person_outline),
                      selectedIcon: Icon(Icons.person),
                      label: 'You'),
                ])),
      );
}
