import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/services/ride_voice.dart';
import 'package:roadsync_mobile/widgets/ride_voice_controls.dart';

class _Session implements RideVoiceSession {
  final interruptions = StreamController<void>.broadcast();
  final micChanges = <bool>[];
  var connected = false;
  var closed = false;
  var permissionDenied = false;

  @override
  Stream<void> get interrupted => interruptions.stream;

  @override
  Future<void> connect(Uri endpoint, String token) async {
    expect(endpoint.toString(), 'wss://pilot.livekit.cloud');
    expect(token, 'one-ride-grant');
    connected = true;
  }

  @override
  Future<void> setMicrophoneEnabled(bool enabled) async {
    if (permissionDenied) throw StateError('Permission denied');
    micChanges.add(enabled);
  }

  @override
  Future<void> close() async {
    closed = true;
    await interruptions.close();
  }
}

void main() {
  late _Session session;
  late bool allowed;
  late int issued;

  setUp(() {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'rider-session'});
    session = _Session();
    allowed = true;
    issued = 0;
    final previousClient = ApiClient.client;
    addTearDown(() {
      ApiClient.client = previousClient;
    });
    ApiClient.client = MockClient((request) async {
      expect(request.headers['Authorization'], 'Bearer rider-session');
      final Object response;
      if (request.method == 'GET') {
        expect(request.url.path, '/api/v1/rides/group/voice');
        response = {'available': allowed};
      } else {
        expect(request.url.path, '/api/v1/rides/group/voice/token');
        issued++;
        response = {
          'url': 'wss://pilot.livekit.cloud',
          'token': 'one-ride-grant',
        };
      }
      return http.Response(jsonEncode(response), 200);
    });
  });

  Future<void> showMap(WidgetTester tester) async {
    await tester.pumpWidget(MaterialApp(
      navigatorObservers: [rideVoiceRouteObserver],
      home: Scaffold(
        body: RideVoiceControls(rideId: 'group', createSession: () => session),
      ),
    ));
    await tester.pumpAndSettle();
  }

  Future<void> press(WidgetTester tester, String label) async {
    await tester.tap(find.text(label));
    await tester.pumpAndSettle();
  }

  testWidgets('join listens muted and each microphone change is deliberate',
      (tester) async {
    await showMap(tester);
    expect(issued, 0);
    expect(session.connected, isFalse);
    await press(tester, 'Join ride voice');
    expect(issued, 1);
    expect(session.connected, isTrue);
    expect(session.micChanges, isEmpty);
    expect(find.text('Ride voice · Microphone muted'), findsOneWidget);
    await press(tester, 'Enable microphone');
    await press(tester, 'Mute microphone');
    expect(session.micChanges, [true, false]);
    await press(tester, 'Leave voice');
    expect(session.closed, isTrue);
  });

  testWidgets('denied microphone never shows an active microphone state',
      (tester) async {
    await showMap(tester);
    await press(tester, 'Join ride voice');
    session.permissionDenied = true;
    await press(tester, 'Enable microphone');
    expect(session.closed, isTrue);
    expect(find.text('Ride voice · Microphone on'), findsNothing);
    expect(find.textContaining('Check permission'), findsOneWidget);
  });

  testWidgets('access loss closes an open microphone', (tester) async {
    await showMap(tester);
    await press(tester, 'Join ride voice');
    await press(tester, 'Enable microphone');
    allowed = false;
    await tester.pump(const Duration(seconds: 16));
    await tester.pumpAndSettle();
    expect(session.closed, isTrue);
    expect(find.textContaining('access could not be verified'), findsOneWidget);
  });

  testWidgets('a reconnect or background transition requires fresh consent',
      (tester) async {
    await showMap(tester);
    await press(tester, 'Join ride voice');
    session.interruptions.add(null);
    await tester.pumpAndSettle();
    expect(session.closed, isTrue);
    expect(issued, 1);

    session = _Session();
    await press(tester, 'Join ride voice');
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    await tester.pumpAndSettle();
    expect(session.closed, isTrue);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(issued, 2);
    expect(find.text('Join ride voice'), findsOneWidget);
  });
}
