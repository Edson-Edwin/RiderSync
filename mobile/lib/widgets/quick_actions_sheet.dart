import 'package:flutter/material.dart';
import '../screens/create_ride_screen.dart';
import '../screens/garage_screen.dart';
import '../screens/emergency_sos_screen.dart';
import '../screens/invitations_screen.dart';

class QuickActionsSheet extends StatelessWidget {
  const QuickActionsSheet({super.key});
  static void show(BuildContext context) => showModalBottomSheet(
      context: context,
      useSafeArea: true,
      builder: (_) => const QuickActionsSheet());
  @override
  Widget build(BuildContext context) => Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        for (final item in [
          (Icons.add_road, 'Plan a ride', const CreateRideScreen()),
          (Icons.mail_outline, 'Ride invitations', const InvitationsScreen()),
          (Icons.two_wheeler, 'Your garage', const GarageScreen()),
          (
            Icons.health_and_safety_outlined,
            'Safety contacts',
            const EmergencySosScreen()
          )
        ])
          ListTile(
              leading: Icon(item.$1),
              title: Text(item.$2),
              trailing: const Icon(Icons.chevron_right),
              onTap: () {
                final navigator = Navigator.of(context);
                navigator.pop();
                navigator.push(MaterialPageRoute(builder: (_) => item.$3));
              })
      ]));
}
