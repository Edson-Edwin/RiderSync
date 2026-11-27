import 'dart:async';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/errors/exceptions.dart';
import '../core/network/api_client.dart';
import '../models/rejoin_plan.dart';
import '../models/map_handoff.dart';
import '../models/ride_model.dart';
import '../services/api_service.dart';
import '../services/location_service.dart';
import '../services/routing_service.dart';
import '../widgets/app_ui.dart';
import 'ride_updates_screen.dart';

Future<bool> _openDirections(Uri uri) =>
    launchUrl(uri, mode: LaunchMode.externalApplication);

class RideRejoinScreen extends StatefulWidget {
  final RideModel ride;
  final String userId;
  final Future<Position> Function() position;
  final Future<bool> Function(Uri) openDirections;
  final DateTime Function() now;
  const RideRejoinScreen(
      {super.key,
      required this.ride,
      required this.userId,
      this.position = LocationService.current,
      this.openDirections = _openDirections,
      this.now = DateTime.now});
  @override
  State<RideRejoinScreen> createState() => _RideRejoinScreenState();
}

class _RideRejoinScreenState extends State<RideRejoinScreen>
    with WidgetsBindingObserver {
  RejoinState? _state;
  Map<String, String> _accepted = {};
  String? _error, _rosterError, _notice, _routeError;
  bool _writing = false, _routing = false, _rosterLoading = false;
  Future<RejoinState?>? _pending;
  Position? _origin;
  RouteResult? _route;
  Timer? _poll;
  final _syncAge = Stopwatch();
  int _generation = 0, _routeGeneration = 0;
  bool _active = true;
  String get _path => '/rides/${widget.ride.id}/rejoin';
  bool get _live =>
      _state != null && (_state!.rideStatus ?? widget.ride.status) == 'ACTIVE';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
    _poll = Timer.periodic(const Duration(seconds: 10), (_) {
      if (!_active || ModalRoute.of(context)?.isCurrent != true) return;
      if (_syncAge.isRunning &&
          _syncAge.elapsed > const Duration(seconds: 30)) {
        setState(() {
          _state = null;
          _clearRoute();
          _error =
              'The plan has not synced recently. Refresh to verify the current stop.';
        });
      }
      if (_origin != null && !_usable(_origin!)) {
        setState(() {
          _route = null;
          _routeError =
              'The starting location has expired. Refresh your route estimate.';
        });
      }
      _refresh();
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    if (_active) {
      _refresh();
      return;
    }
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden ||
        state == AppLifecycleState.detached) {
      ++_generation;
      _pending = null;
      setState(() {
        _state = null;
        _clearRoute();
      });
    }
  }

  @override
  void dispose() {
    _poll?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  void _clearRoute() {
    ++_routeGeneration;
    _origin = null;
    _route = null;
    _routeError = null;
    _routing = false;
  }

  Future<RejoinState?> _refresh() {
    if (_writing) return Future.value(null);
    final pending = _pending;
    if (pending != null) return pending;
    final generation = ++_generation;
    late final Future<RejoinState?> read;
    read = _read(generation).whenComplete(() {
      if (identical(_pending, read)) _pending = null;
    });
    return _pending = read;
  }

  Future<RejoinState?> _read(int generation) async {
    try {
      final next = RejoinState.fromJson(await ApiClient.get(_path));
      if (!mounted || generation != _generation || !_active) return null;
      _apply(next);
      return next;
    } catch (e) {
      if (mounted && generation == _generation) {
        setState(() {
          _state = null;
          _accepted = {};
          _clearRoute();
          _error = friendlyError(e);
        });
      }
      return null;
    }
  }

  void _apply(RejoinState next) {
    final previous = _state?.forRider(widget.userId),
        current = next.forRider(widget.userId);
    setState(() {
      if (previous == null ||
          current == null ||
          !previous.sameAgreement(current) ||
          (next.rideStatus ?? widget.ride.status) != 'ACTIVE') {
        _clearRoute();
      }
      _state = next;
      _error = null;
      _syncAge
        ..reset()
        ..start();
      if (!next.canManage) _accepted = {};
    });
    if (next.canManage && _live && !_rosterLoading) _loadNames();
  }

  Future<void> _loadNames() async {
    _rosterLoading = true;
    try {
      final rows = await ApiService.participants(widget.ride.id);
      if (mounted && _state?.canManage == true) {
        setState(() {
          _accepted = {
            for (final p in rows.where((p) => p['status'] == 'ACCEPTED'))
              p['user_id'] as String: (p['full_name'] as String? ?? '').trim()
          };
          _rosterError = null;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _accepted = {};
          _rosterError = friendlyError(e);
        });
      }
    } finally {
      _rosterLoading = false;
    }
  }

  Future<void> _act(String action, int revision,
      {String? target, String? waypoint, String? note}) async {
    if (_writing || !_live || _state == null) return;
    final writeGeneration = ++_generation;
    _pending = null;
    setState(() {
      _writing = true;
      _notice = null;
      _clearRoute();
    });
    bool reload = false;
    try {
      final next =
          RejoinState.fromJson(await ApiClient.post('$_path/actions', body: {
        'action': action,
        'revision': revision,
        if (target != null) 'user_id': target,
        if (waypoint != null) 'waypoint_id': waypoint,
        if (note != null && note.isNotEmpty) 'note': note,
      }));
      if (mounted && _active && writeGeneration == _generation) {
        _apply(next);
      } else {
        reload = true;
      }
    } catch (e) {
      reload = true;
      if (mounted) {
        setState(() {
          _notice = e is ServerException && e.statusCode == 409
              ? 'The regroup plan changed. Review the current stop before responding.'
              : e is NetworkException
                  ? 'Delivery is uncertain. Verify the current plan before trying again.'
                  : friendlyError(e);
          _state = null;
          _clearRoute();
        });
      }
    } finally {
      if (mounted) {
        setState(() => _writing = false);
        if (reload && _active) await _refresh();
      }
    }
  }

  String _name(String id) =>
      _accepted[id]?.isNotEmpty == true ? _accepted[id]! : 'Rider $id';

  Future<void> _propose(String target, RejoinState viewed) async {
    String? waypoint;
    var note = '';
    final form = GlobalKey<FormState>();
    final revision = viewed.forRider(target)?.revision ?? 0;
    final yes = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: Text('Propose a stop for ${_name(target)}'),
                scrollable: true,
                content: Form(
                    key: form,
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      DropdownButtonFormField<String>(
                          isExpanded: true,
                          decoration: const InputDecoration(
                              labelText: 'Fixed meeting stop'),
                          items: [
                            for (final w in viewed.candidates)
                              DropdownMenuItem(
                                  value: w['id'] as String,
                                  child: Text(
                                      '${w['name']} (${w['latitude']}, ${w['longitude']})',
                                      overflow: TextOverflow.ellipsis))
                          ],
                          validator: (v) => v == null ? 'Select a stop.' : null,
                          onChanged: (v) => waypoint = v),
                      TextFormField(
                          maxLength: 400,
                          decoration: const InputDecoration(
                              labelText: 'Meeting instructions (optional)'),
                          onChanged: (v) => note = v.trim(),
                          validator: (v) => (v ?? '').trim().length > 400
                              ? 'Use at most 400 characters.'
                              : null),
                    ])),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () {
                        if (form.currentState!.validate()) {
                          Navigator.pop(ctx, true);
                        }
                      },
                      child: const Text('Send proposal'))
                ]));
    if (yes == true && mounted) {
      await _act('PROPOSE', revision,
          target: target, waypoint: waypoint, note: note);
    }
  }

  bool _usable(Position p) {
    final age = widget.now().difference(p.timestamp);
    return !age.isNegative &&
        age <= const Duration(seconds: 60) &&
        p.accuracy.isFinite &&
        p.accuracy > 0 &&
        p.accuracy <= 100 &&
        p.latitude.isFinite &&
        p.longitude.isFinite &&
        p.latitude.abs() <= 90 &&
        p.longitude.abs() <= 180;
  }

  String _fixLabel(Position p) {
    final seconds = widget.now().difference(p.timestamp).inSeconds;
    final age = seconds < 0
        ? 'Time unavailable'
        : seconds < 60
            ? '${seconds}s ago'
            : '${seconds ~/ 60}m ago';
    final accuracy = p.accuracy.isFinite && p.accuracy > 0
        ? 'accuracy about ${p.accuracy.ceil()} m'
        : 'accuracy unavailable';
    return 'Starting location: $age · $accuracy';
  }

  Future<bool> _verify(RejoinPlan viewed) async {
    final next = await _refresh();
    if (!mounted) return false;
    final current = next?.forRider(widget.userId);
    if (!_live || current == null || !viewed.sameAgreement(current)) {
      setState(
          () => _notice = 'Review the current regroup plan before navigating.');
      return false;
    }
    return true;
  }

  Future<void> _estimate(RejoinPlan plan) async {
    if (_routing || _writing) return;
    final generation = ++_routeGeneration;
    setState(() {
      _route = null;
      _origin = null;
      _routeError = null;
      _routing = true;
    });
    try {
      if (!await _verify(plan) || !mounted || generation != _routeGeneration) {
        return;
      }
      final fix = await widget.position();
      if (!mounted || generation != _routeGeneration) return;
      setState(() => _origin = fix);
      if (!_usable(fix)) {
        setState(() => _routeError =
            'A fresh, more accurate starting location is needed for a route estimate.');
        return;
      }
      final result = await RoutingService.fetchRoute(
          start: LatLng(fix.latitude, fix.longitude),
          destination: plan.destination!,
          vehicleProfile: widget.ride.vehicleProfile);
      if (!mounted ||
          generation != _routeGeneration ||
          !await _verify(plan) ||
          !mounted ||
          generation != _routeGeneration) {
        return;
      }
      setState(() {
        if (!_usable(fix)) {
          _routeError =
              'The starting location expired. Refresh your route estimate.';
        } else {
          _route = result;
        }
      });
    } catch (e) {
      if (mounted && generation == _routeGeneration) {
        setState(() => _routeError = friendlyError(e));
      }
    } finally {
      if (mounted && generation == _routeGeneration) {
        setState(() => _routing = false);
      }
    }
  }

  Future<void> _directions(RejoinPlan plan) async {
    if (!await _verify(plan) || !mounted) return;
    if (!await reviewBeforeRideNavigation(context, widget.ride.id,
            action: 'Open Maps', handoffSummary: mapsSharingNotice) ||
        !mounted ||
        !await _verify(plan) ||
        !mounted) return;
    try {
      if (await widget.openDirections(plan.directions!)) return;
    } catch (_) {}
    if (mounted) {
      showMessage(context,
          'Could not open Maps. Use the fixed coordinates shown for this stop.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = _state;
    return Scaffold(
        appBar: AppBar(title: const Text('Regroup at a stop'), actions: [
          IconButton(
              tooltip: 'Refresh regroup plan',
              onPressed: _writing ? null : _refresh,
              icon: const Icon(Icons.refresh))
        ]),
        body: state == null && _error == null && _notice == null
            ? const LoadingPanel()
            : ListView(padding: const EdgeInsets.all(20), children: [
                if (_notice != null)
                  Semantics(liveRegion: true, child: Text(_notice!)),
                if (_error != null)
                  StatePanel(
                      title: 'Regroup plan unavailable',
                      message: _error!,
                      actionLabel: 'Retry',
                      onAction: _refresh),
                if (state != null && !_live)
                  const Text(
                      'Regroup planning is available during an active ride.'),
                if (state != null && _live) ..._content(state),
              ]));
  }

  List<Widget> _content(RejoinState state) {
    final mine = state.forRider(widget.userId);
    return [
      const Text(
          'When stopped, agree on a meeting point. Ride there at your own pace.'),
      if (mine != null) ..._plan(mine, true),
      if (mine == null || !mine.open)
        FilledButton(
            onPressed:
                _writing ? null : () => _act('REQUEST', mine?.revision ?? 0),
            child: const Text('Request a regroup stop')),
      if (state.canManage) ...[
        const Divider(height: 32),
        Text('Group regroup plans',
            style: Theme.of(context).textTheme.titleLarge),
        if (_rosterError != null) Text('Rider list unavailable. $_rosterError'),
        if (state.candidates.isEmpty)
          const Text('This ride has no saved meeting stops.'),
        for (final id in {
          ...state.plans.map((p) => p.userId),
          ..._accepted.keys
        }.where((id) => id != widget.userId))
          Card(
              child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(_name(id),
                            style: Theme.of(context).textTheme.titleMedium),
                        if (state.forRider(id) case final p?)
                          ..._plan(p, false),
                        if (_accepted.containsKey(id) &&
                            state.candidates.isNotEmpty)
                          OutlinedButton(
                              onPressed:
                                  _writing ? null : () => _propose(id, state),
                              child: Text(state.forRider(id)?.open == true &&
                                      state.forRider(id)?.status != 'REQUESTED'
                                  ? 'Change meeting stop'
                                  : 'Propose meeting stop')),
                      ]))),
      ]
    ];
  }

  List<Widget> _plan(RejoinPlan p, bool mine) {
    final open = p.open;
    return [
      Text(p.statusLabel, style: Theme.of(context).textTheme.titleMedium),
      if (open && p.stopName != null) Text(p.stopName!),
      if (open && p.destination != null)
        SelectableText(
            'Fixed stop: ${p.destination!.latitude}, ${p.destination!.longitude}'),
      if (open && p.proposedAt != null)
        Text('Proposed ${shortDate(p.proposedAt)}'),
      if (p.note?.isNotEmpty == true && open) Text(p.note!),
      if (p.responseNote?.isNotEmpty == true) Text(p.responseNote!),
      if (open && p.status != 'REQUESTED' && p.destination == null)
        const Text(
            'This stop has no valid map coordinates. Ask a leader to choose another stop.'),
      if (mine && p.status == 'PROPOSED')
        FilledButton(
            onPressed: _writing || p.destination == null
                ? null
                : () => _act('ACCEPT', p.revision),
            child: const Text('Accept meeting stop')),
      if (mine && p.status == 'ACCEPTED' && p.directions != null) ...[
        OutlinedButton(
            onPressed: _writing ? null : () => _directions(p),
            child: const Text('Open fixed stop in Maps')),
        Text(
            '${MapHandoff.forMode('driving').label} uses driving directions to this fixed stop. Motorcycle access is unverified. Check RiderSync for changes when stopped.'),
        OutlinedButton(
            onPressed: _writing || _routing ? null : () => _estimate(p),
            child:
                Text(_routing ? 'Estimating…' : 'Estimate from my location')),
        if (_origin != null) Text(_fixLabel(_origin!)),
        if (_routeError != null) Text(_routeError!),
        if (_route != null && _origin != null && _usable(_origin!)) ...[
          Text(
              '${_route!.straightLine ? 'Straight-line distance' : 'Estimated route'}: ${_route!.distanceKm.toStringAsFixed(1)} km${_route!.duration.isEmpty ? ' · travel time unavailable' : ' · about ${_route!.duration}'}'),
          Text(_route!.profileLabel),
          if (_route!.instructions.isNotEmpty)
            ExpansionTile(title: const Text('Route directions'), children: [
              for (final step in _route!.instructions)
                ListTile(title: Text(step))
            ]),
        ],
        FilledButton(
            onPressed: _writing ? null : () => _act('ARRIVE', p.revision),
            child: const Text('Report my arrival')),
      ],
      if (mine && ['PROPOSED', 'ACCEPTED'].contains(p.status))
        TextButton(
            onPressed: _writing ? null : () => _act('DECLINE', p.revision),
            child: const Text('Decline meeting stop')),
      if (open &&
          ((!mine && _state?.canManage == true) ||
              (mine && p.status == 'REQUESTED')))
        TextButton(
            onPressed: _writing
                ? null
                : () =>
                    _act('CANCEL', p.revision, target: mine ? null : p.userId),
            child: Text(p.status == 'REQUESTED'
                ? 'Cancel regroup request'
                : 'Cancel meeting plan')),
    ];
  }
}
