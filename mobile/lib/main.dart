import 'package:flutter/material.dart';
import 'screens/live_tracking_screen.dart';

void main() {
  runApp(const RiderSyncApp());
}

class RiderSyncApp extends StatelessWidget {
  const RiderSyncApp({Key? key}) : super(key: key);

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'RiderSync',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        primarySwatch: Colors.grey,
        scaffoldBackgroundColor: Colors.black,
        brightness: Brightness.dark,
      ),
      // For demo purposes, we bypass login and jump straight to the live tracking screen
      home: const LiveTrackingScreen(
        rideId: 'ride-456',
        userId: 'test-user-123',
        token: 'ey...', // In reality, this would be fetched from auth
      ),
    );
  }
}
