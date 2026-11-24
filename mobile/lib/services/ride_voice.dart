import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

abstract interface class RideVoiceSession {
  Stream<void> get interrupted;

  Future<void> connect(Uri endpoint, String token);
  Future<void> setMicrophoneEnabled(bool enabled);
  Future<void> close();
}

typedef RideVoiceSessionFactory = RideVoiceSession Function();

final rideVoiceSessionFactoryProvider =
    Provider<RideVoiceSessionFactory?>((ref) => null);

final rideVoiceRouteObserver = RouteObserver<PageRoute<dynamic>>();
