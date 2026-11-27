import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'ride_update_push.dart';

final rideUpdatePush = RideUpdatePush(FirebaseRidePushDevice());

class FirebaseRidePushDevice implements RidePushDevice {
  @override
  bool get supported =>
      !kIsWeb &&
      [TargetPlatform.android, TargetPlatform.iOS]
          .contains(defaultTargetPlatform);
  @override
  Future<void> initialize() async {
    try {
      if (Firebase.apps.isNotEmpty) return;
      await Firebase.initializeApp();
    } catch (_) {
      throw const FormatException(
          'This app build is not configured for device notifications. Ride updates remain available in the app.');
    }
  }

  @override
  Future<bool> permitted({required bool ask}) async {
    final messaging = FirebaseMessaging.instance;
    final settings = ask
        ? await messaging.requestPermission(
            alert: true, badge: false, sound: true)
        : await messaging.getNotificationSettings();
    return [AuthorizationStatus.authorized, AuthorizationStatus.provisional]
        .contains(settings.authorizationStatus);
  }

  @override
  Future<String?> token() async {
    final messaging = FirebaseMessaging.instance;
    await messaging.setAutoInitEnabled(true);
    if (defaultTargetPlatform == TargetPlatform.iOS &&
        await messaging.getAPNSToken() == null) return null;
    return messaging.getToken();
  }

  @override
  Future<void> stop() async {
    await initialize();
    await FirebaseMessaging.instance.setAutoInitEnabled(false);
    await FirebaseMessaging.instance.deleteToken();
  }

  Map<String, dynamic> _event(RemoteMessage message) => {
        'ride_id': message.data['ride_id'],
        'version': message.data['version'],
        'message_id': message.messageId,
      };

  @override
  Stream<String> get rotations => FirebaseMessaging.instance.onTokenRefresh;
  @override
  Stream<Map<String, dynamic>> get opened =>
      FirebaseMessaging.onMessageOpenedApp.map(_event);
  @override
  Stream<Map<String, dynamic>> get foreground =>
      FirebaseMessaging.onMessage.map(_event);
  @override
  Future<Map<String, dynamic>?> initial() async {
    final message = await FirebaseMessaging.instance.getInitialMessage();
    return message == null ? null : _event(message);
  }
}
