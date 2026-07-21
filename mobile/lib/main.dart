import 'package:flutter/material.dart';

void main() {
  runApp(const RiderSyncApp());
}

class RiderSyncApp extends StatelessWidget {
  const RiderSyncApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'RiderSync',
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: Colors.deepOrange),
        useMaterial3: true,
      ),
      home: const Scaffold(
        body: Center(
          child: Text('Welcome to RiderSync Mobile'),
        ),
      ),
    );
  }
}
