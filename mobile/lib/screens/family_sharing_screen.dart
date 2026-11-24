import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/storage/secure_storage.dart';
import '../services/api_service.dart';
import '../services/family_sharing_service.dart';
import '../services/live_tracking_controller.dart';
import '../services/location_service.dart';
import '../widgets/app_ui.dart';

final familyRouteObserver = RouteObserver<PageRoute<dynamic>>();

String _time(BuildContext context, DateTime date) =>
    TimeOfDay.fromDateTime(date.toLocal()).format(context);

class FamilySharingScreen extends ConsumerStatefulWidget {
  final String rideId;
  const FamilySharingScreen({super.key, required this.rideId});
  @override
  ConsumerState<FamilySharingScreen> createState() =>
      _FamilySharingScreenState();
}

class _FamilySharingScreenState extends ConsumerState<FamilySharingScreen>
    with WidgetsBindingObserver, RouteAware {
  final _emails = TextEditingController();
  late final FamilyPublisher _publisher;
  Timer? _timer;
  PageRoute<dynamic>? _route;
  bool _foreground = true,
      _visible = true,
      _checking = true,
      _verified = false,
      _busy = false;
  int _minutes = 15, _load = 0;
  String? _error;
  bool get _present =>
      mounted && _visible && _foreground && _publisher.currentAccount;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _publisher = FamilyPublisher(widget.rideId, locate: () async {
      final fix = await LocationService.current();
      return FamilyFix(fix.latitude, fix.longitude, fix.timestamp);
    }, clearGroup: () async {
      final group = ref.read(liveTrackingProvider);
      await group.waitForStop();
      if (group.busy || group.displayedRide != null) {
        throw const FormatException(
            'Stop group sharing on the live ride map and wait for confirmation first.');
      }
      // A prior process or device may have left a group marker for this ride.
      await ApiService.sendLiveLocation(
          rideId: widget.rideId, latitude: 0, longitude: 0, speedKmh: -1);
    });
    _recover();
    _timer = Timer.periodic(const Duration(seconds: 5), (_) async {
      if (!_present) return;
      await _publisher.tick();
      if (_present) setState(() {});
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final route = ModalRoute.of(context);
    if (route is PageRoute<dynamic> && !identical(route, _route)) {
      familyRouteObserver.unsubscribe(this);
      _route = route;
      familyRouteObserver.subscribe(this, route);
    }
  }

  Future<void> _recover() async {
    final load = ++_load;
    setState(() {
      _checking = true;
      _verified = false;
      _error = null;
    });
    try {
      await _publisher.recover();
      if (_present && load == _load) setState(() => _verified = true);
    } catch (e) {
      if (_present && load == _load) setState(() => _error = friendlyError(e));
    } finally {
      if (_present && load == _load) setState(() => _checking = false);
    }
  }

  Future<void> _act(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (e) {
      if (_present) {
        setState(() => _error = friendlyError(e));
        // A lost create response may still have allocated a session. Never
        // start GPS again automatically after checking its outcome.
        if (_publisher.session == null) {
          final failure = _error;
          await _recover();
          if (_present && _error == null) setState(() => _error = failure);
        }
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _deactivateSharing() async {
    _load++;
    // Keep the Stop result available when a rider returns after locking.
    await _publisher.stop();
    if (mounted) setState(() {});
  }

  @override
  void didPushNext() {
    _visible = false;
    unawaited(_deactivateSharing());
  }

  @override
  void didPopNext() {
    _visible = true;
    if (_foreground) _recover();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.inactive &&
        _publisher.starting &&
        !_publisher.running) return; // OS permission dialog
    if (state == AppLifecycleState.resumed) {
      if (!_foreground) {
        _foreground = true;
        if (_visible) _recover();
      }
    } else if (_foreground) {
      _foreground = false;
      unawaited(_deactivateSharing());
    }
  }

  @override
  void dispose() {
    _visible = false;
    familyRouteObserver.unsubscribe(this);
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    unawaited(_publisher.stop());
    _emails.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = _publisher.session;
    final delivered = _publisher.lastPublished;
    final group = ref.watch(liveTrackingProvider);
    final groupOn = group.busy || group.displayedRide != null;
    return Scaffold(
        appBar: AppBar(title: const Text('Family location sharing')),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          const Text(
              'Only the RiderSync accounts you choose can see your exact, most recent GPS point. Family viewers do not join your ride.'),
          const SizedBox(height: 12),
          const Text(
              'Start away from home and stop before you get home. Keep this screen open to send updates. Closing it or locking your phone stops GPS.'),
          if (_error != null)
            Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Text(_error!)),
          if (_publisher.message != null) Text(_publisher.message!),
          if (_checking) const LinearProgressIndicator(),
          if (s != null) ...[
            const SizedBox(height: 16),
            Text(_publisher.running
                ? delivered == null ||
                        DateTime.now().difference(delivered) >=
                            const Duration(seconds: 30)
                    ? 'Waiting for a fresh GPS point'
                    : 'Sharing exact location'
                : 'GPS is off on this phone'),
            Text('Access expires at ${_time(context, s.expires)}.'),
            for (final v in s.viewers.entries)
              ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(v.value),
                  trailing: TextButton(
                      onPressed: _busy
                          ? null
                          : () => _act(() => _publisher.revoke(v.key)),
                      child: const Text('Remove'))),
            FilledButton(
                onPressed: _busy && !_publisher.running
                    ? null
                    : () async {
                        await _publisher.stop();
                        if (mounted) setState(() {});
                      },
                child: Text(_publisher.unconfirmed
                    ? 'Retry Stop'
                    : 'Stop for everyone')),
          ] else if (_verified) ...[
            const SizedBox(height: 16),
            TextField(
                controller: _emails,
                keyboardType: TextInputType.emailAddress,
                enabled: !_busy,
                decoration: const InputDecoration(
                    labelText: 'Who can see your location?',
                    helperText:
                        'Enter up to five account emails, separated by commas.',
                    helperMaxLines: 2)),
            const SizedBox(height: 12),
            DropdownButtonFormField<int>(
                value: _minutes,
                decoration: const InputDecoration(labelText: 'Access duration'),
                items: [
                  for (final minutes in [15, 30, 60])
                    DropdownMenuItem(
                        value: minutes, child: Text('$minutes minutes'))
                ],
                onChanged: _busy
                    ? null
                    : (n) {
                        if (n != null) setState(() => _minutes = n);
                      }),
            if (groupOn)
              const Text(
                  'Stop group sharing on the live ride map before starting a family share.'),
            const SizedBox(height: 12),
            const Text(
                'Starting clears your group location for this ride. Your family can still remember or save a position they have seen.'),
            FilledButton(
                onPressed: _busy || groupOn
                    ? null
                    : () =>
                        _act(() => _publisher.start(_emails.text, _minutes)),
                child:
                    Text(_busy ? 'Preparing…' : 'Share with these accounts')),
            if (_busy)
              TextButton(
                  onPressed: () => _publisher.stop(),
                  child: const Text('Cancel preparation')),
          ] else if (!_checking)
            OutlinedButton(
                onPressed: _busy ? null : _recover,
                child: const Text('Check existing share')),
        ]));
  }
}

class FamilyInboxScreen extends StatefulWidget {
  const FamilyInboxScreen({super.key});
  @override
  State<FamilyInboxScreen> createState() => _FamilyInboxScreenState();
}

class _FamilyInboxScreenState extends State<FamilyInboxScreen>
    with WidgetsBindingObserver, RouteAware {
  final _account = SecureStorage.sessionGeneration;
  int _generation = 0;
  List<FamilyView> _inbox = [];
  FamilyView? _current;
  String? _selected, _error;
  PageRoute<dynamic>? _route;
  bool _busy = false, _visible = true, _foreground = true;
  Timer? _poll, _hidePoint;
  bool get _present =>
      mounted &&
      _visible &&
      _foreground &&
      _account == SecureStorage.sessionGeneration;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
    _poll = Timer.periodic(const Duration(seconds: 3), (_) {
      if (!_present) return;
      if (_selected != null) {
        _refresh();
      } else if (_inbox.isNotEmpty) {
        setState(() =>
            _inbox.removeWhere((s) => !s.expires.isAfter(DateTime.now())));
      }
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final route = ModalRoute.of(context);
    if (route is PageRoute<dynamic> && !identical(_route, route)) {
      familyRouteObserver.unsubscribe(this);
      _route = route;
      familyRouteObserver.subscribe(this, route);
    }
  }

  void _clear() {
    _generation++;
    _hidePoint?.cancel();
    if (mounted)
      setState(() {
        _current = null;
        _inbox = [];
        _busy = false;
        _error = null;
      });
  }

  void _select(String? id) {
    _clear();
    _selected = id;
    _refresh();
  }

  Future<void> _refresh() async {
    if (!_present || _busy) return;
    final generation = _generation, id = _selected;
    setState(() => _busy = true);
    try {
      if (id == null) {
        final items = await FamilySharingApi.inbox();
        if (_present && _generation == generation)
          setState(() {
            _inbox =
                items.where((s) => s.expires.isAfter(DateTime.now())).toList();
            _error = null;
          });
      } else {
        final result = await FamilySharingApi.view(id);
        if (!_present || _generation != generation) return;
        final now = DateTime.now();
        if (result.id != id || !result.expires.isAfter(now))
          throw const FormatException('This share is unavailable.');
        _hidePoint?.cancel();
        setState(() {
          _current = result.visible(now) == null ? null : result;
          _error = null;
        });
        if (_current != null) {
          // Bound stale access even during an in-flight network timeout or
          // a backwards device clock adjustment. Never persist a location.
          final limit = [
            result.validUntil!.difference(now),
            result.expires.difference(now),
            result.point!.measured
                .add(const Duration(seconds: 30))
                .difference(now),
            const Duration(seconds: 6)
          ].reduce((a, b) => a < b ? a : b);
          _hidePoint = Timer(limit, () {
            if (mounted && _generation == generation)
              setState(() => _current = null);
          });
        }
      }
    } catch (e) {
      if (_present && _generation == generation)
        setState(() {
          _current = null;
          _inbox = [];
          _error = friendlyError(e);
        });
    } finally {
      if (_present && _generation == generation) setState(() => _busy = false);
    }
  }

  @override
  void didPushNext() {
    _visible = false;
    _clear();
  }

  @override
  void didPopNext() {
    _visible = true;
    if (_foreground) _refresh();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _foreground = true;
      if (_visible) _refresh();
    } else {
      _foreground = false;
      _clear();
    }
  }

  @override
  void dispose() {
    _generation++;
    _poll?.cancel();
    _hidePoint?.cancel();
    familyRouteObserver.unsubscribe(this);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now(), current = _present ? _current : null;
    final point = current?.visible(now);
    return Scaffold(
        appBar: AppBar(title: const Text('Location shared with me')),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          if (_busy) const LinearProgressIndicator(),
          if (_error != null) Text(_error!),
          if (_selected == null) ...[
            if (_inbox.isEmpty && !_busy && _error == null)
              const Text('No one is sharing their location with this account.'),
            for (final s
                in _inbox.where((s) => _present && s.expires.isAfter(now)))
              ListTile(
                  title: Text(s.name),
                  subtitle: Text('Access until ${_time(context, s.expires)}'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => _select(s.id)),
            OutlinedButton(
                onPressed: _busy ? null : _refresh,
                child: const Text('Refresh shared locations')),
          ] else ...[
            if (point != null) ...[
              Text(current!.name,
                  style: Theme.of(context).textTheme.titleLarge),
              Text(
                  'Latitude ${point.latitude.toStringAsFixed(6)}\nLongitude ${point.longitude.toStringAsFixed(6)}'),
              Text('Measured ${point.measured.toLocal()}'),
              Text('Access until ${_time(context, current.expires)}'),
            ] else if (_error == null)
              const Text('Waiting for a current location.'),
            TextButton(
                onPressed: () => _select(null),
                child: const Text('Back to shared locations')),
          ]
        ]));
  }
}
