import 'package:flutter/material.dart';
import '../services/firebase_ride_push.dart';
import '../widgets/app_ui.dart';

class RidePushSettingsScreen extends StatefulWidget {
  const RidePushSettingsScreen({super.key});
  @override
  State<RidePushSettingsScreen> createState() => _RidePushSettingsScreenState();
}

class _RidePushSettingsScreenState extends State<RidePushSettingsScreen> {
  bool enabled = false, available = false, busy = true;
  String? error;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    error = null;
    try {
      enabled = await rideUpdatePush.enabled();
      available = await rideUpdatePush.available();
    } catch (e) {
      error = friendlyError(e);
    }
    if (mounted) setState(() => busy = false);
  }

  Future<void> _toggle(bool value) async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      if (value) {
        await rideUpdatePush.enable();
      } else if (!await rideUpdatePush.disable()) {
        error =
            'Notifications are disabled in this app. Server removal is unconfirmed and will be retried on your next sign-in.';
      }
      enabled = await rideUpdatePush.enabled();
    } catch (e) {
      error = friendlyError(e);
    }
    if (mounted) setState(() => busy = false);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Ride update notifications')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        SwitchListTile(
            value: enabled,
            onChanged: busy || (!enabled && !available) ? null : _toggle,
            title: const Text('Notify this device'),
            subtitle: const Text(
                'Get a general alert when a ride plan changes or a leader reminds outstanding riders. Open RiderSync to read the changes and acknowledge them.')),
        if (busy) const LinearProgressIndicator(),
        if (!busy && !available && error == null)
          const Text(
              'Device notifications are unavailable on this deployment. Your ride updates are available in the app.'),
        if (error != null) Text(error!),
        if (!busy && !available)
          TextButton(
              onPressed: () {
                setState(() => busy = true);
                _load();
              },
              child: const Text('Check availability')),
      ]));
}
