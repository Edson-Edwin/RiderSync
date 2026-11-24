import 'dart:async';

import 'package:flutter/material.dart';

import '../core/network/api_client.dart';
import '../services/ride_voice.dart';

class RideVoiceControls extends StatefulWidget {
  final String rideId;
  final RideVoiceSessionFactory createSession;

  const RideVoiceControls({
    super.key,
    required this.rideId,
    required this.createSession,
  });

  @override
  State<RideVoiceControls> createState() => _RideVoiceControlsState();
}

class _RideVoiceControlsState extends State<RideVoiceControls>
    with WidgetsBindingObserver, RouteAware {
  PageRoute<dynamic>? _route;
  RideVoiceSession? _session;
  StreamSubscription<void>? _interrupted;
  Timer? _review;
  Future<void>? _closing;
  int _generation = 0;
  bool _available = false;
  bool _busy = false;
  bool _connected = false;
  bool _speaking = false;
  bool _foreground = true;
  String? _message;

  String get _path => '/rides/${Uri.encodeComponent(widget.rideId)}/voice';
  bool get _visible => mounted && _foreground && _route?.isCurrent != false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(_loadAvailability());
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final route = ModalRoute.of(context);
    if (route == _route) return;
    rideVoiceRouteObserver.unsubscribe(this);
    _route = route is PageRoute<dynamic> ? route : null;
    if (_route case final page?) rideVoiceRouteObserver.subscribe(this, page);
  }

  @override
  void didPushNext() => _leaveView();

  @override
  void didPop() => _leaveView();

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // A system microphone permission prompt can briefly make the app inactive.
    if (state == AppLifecycleState.inactive) return;
    _foreground = state == AppLifecycleState.resumed;
    if (!_foreground) _leaveView();
  }

  void _leaveView() {
    if (_busy || _session != null) {
      unawaited(_disconnect('Ride voice ended when you left the map.'));
    }
  }

  Future<bool> _readAvailability() async {
    final result = await ApiClient.request('GET', _path);
    return result is Map && result['available'] == true;
  }

  Future<void> _loadAvailability() async {
    try {
      final available = await _readAvailability();
      if (mounted) setState(() => _available = available);
    } catch (_) {
      // A missing or unconfigured voice service should not block the ride map.
    }
  }

  Future<void> _join() async {
    if (!_visible || !_available || _busy || _session != null) return;
    final generation = ++_generation;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      final result = await ApiClient.request('POST', '$_path/token');
      if (!_visible || _generation != generation) return;
      final url = result is Map ? result['url'] : null;
      final token = result is Map ? result['token'] : null;
      final endpoint = url is String ? Uri.tryParse(url) : null;
      if (endpoint == null ||
          endpoint.scheme != 'wss' ||
          endpoint.host.isEmpty ||
          endpoint.userInfo.isNotEmpty ||
          token is! String ||
          token.isEmpty) {
        throw const FormatException('Invalid ride voice grant.');
      }
      final session = _session = widget.createSession();
      _interrupted = session.interrupted.listen((_) {
        if (identical(_session, session)) {
          unawaited(
              _disconnect('Ride voice disconnected. Join again to listen.'));
        }
      });
      await session.connect(endpoint, token);
      if (!mounted || _generation != generation) return;
      if (!_visible) {
        await _disconnect('Ride voice ended when you left the map.');
        return;
      }
      setState(() => _connected = true);
      _scheduleReview();
    } catch (_) {
      if (mounted && _generation == generation) {
        await _disconnect('Couldn’t join ride voice. Try again when stopped.');
      }
    } finally {
      if (mounted && _generation == generation) setState(() => _busy = false);
    }
  }

  void _scheduleReview() {
    _review = Timer(const Duration(seconds: 15), () async {
      final generation = _generation;
      var allowed = false;
      try {
        allowed = await _readAvailability();
      } catch (_) {
        // End the call if current rider eligibility can no longer be checked.
      }
      if (!mounted || _generation != generation) return;
      if (!allowed) {
        await _disconnect(
            'Ride voice ended because access could not be verified.');
        return;
      }
      _scheduleReview();
    });
  }

  Future<void> _toggleMicrophone() async {
    final session = _session;
    if (!_visible || !_connected || _busy || session == null) return;
    final generation = _generation;
    final enabled = !_speaking;
    setState(() => _busy = true);
    try {
      if (enabled && !await _readAvailability()) {
        if (_generation == generation)
          await _disconnect('Ride voice access ended.');
        return;
      }
      if (!_visible || _generation != generation) return;
      await session.setMicrophoneEnabled(enabled);
      if (mounted && _generation == generation)
        setState(() => _speaking = enabled);
    } catch (_) {
      if (mounted && _generation == generation) {
        await _disconnect(enabled
            ? 'Couldn’t start the microphone. Check permission before joining again.'
            : 'Ride voice ended because the microphone could not be muted.');
      }
    } finally {
      if (mounted && _generation == generation) setState(() => _busy = false);
    }
  }

  void _retireSession() {
    _review?.cancel();
    unawaited(_interrupted?.cancel());
    _interrupted = null;
    final session = _session;
    _session = null;
    if (session != null) _closing = _close(session);
  }

  Future<void> _close(RideVoiceSession session) async {
    try {
      await session.close();
    } catch (_) {
      // Credentials and controls have already been discarded.
    }
  }

  Future<void> _disconnect([String? message]) async {
    final generation = ++_generation;
    _retireSession();
    if (!mounted) return;
    setState(() {
      _connected = false;
      _speaking = false;
      _busy = true;
      _message = message;
    });
    await _closing;
    if (mounted && _generation == generation) setState(() => _busy = false);
  }

  @override
  void dispose() {
    _generation++;
    _retireSession();
    rideVoiceRouteObserver.unsubscribe(this);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!_available) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Semantics(
        liveRegion: true,
        child: Text(_message ??
            (_connected
                ? (_speaking
                    ? 'Ride voice · Microphone on'
                    : 'Ride voice · Microphone muted')
                : 'Ride voice opens with your microphone muted. Use controls while stopped.')),
      ),
      Wrap(spacing: 8, children: [
        if (_connected)
          OutlinedButton.icon(
            onPressed: _busy ? null : _toggleMicrophone,
            icon: Icon(_speaking ? Icons.mic : Icons.mic_off),
            label: Text(_speaking ? 'Mute microphone' : 'Enable microphone'),
          ),
        if (_connected || _session != null)
          TextButton(onPressed: _disconnect, child: const Text('Leave voice'))
        else
          OutlinedButton.icon(
            onPressed: _busy ? null : _join,
            icon: const Icon(Icons.headset),
            label: Text(_busy ? 'Connecting…' : 'Join ride voice'),
          ),
      ]),
    ]);
  }
}
