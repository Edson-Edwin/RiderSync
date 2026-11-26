import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../core/errors/exceptions.dart';
import '../core/storage/secure_storage.dart';
import '../models/emergency_contact_model.dart';
import '../models/offline_ride_pack.dart';
import '../models/ride_briefing.dart';
import '../models/ride_model.dart';
import '../services/api_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/ride_briefing_fields.dart';

String _stamp(DateTime value) => value.toLocal().toString().split('.').first;
String _age(DateTime time) {
  final elapsed = DateTime.now().toUtc().difference(time);
  if (elapsed.inDays > 0) return '${elapsed.inDays}d ago';
  if (elapsed.inHours > 0) return '${elapsed.inHours}h ago';
  if (elapsed.inMinutes > 0) return '${elapsed.inMinutes}m ago';
  return 'just now';
}

class OfflineRidePacksScreen extends StatefulWidget {
  const OfflineRidePacksScreen({super.key});
  @override
  State<OfflineRidePacksScreen> createState() => _OfflineRidePacksScreenState();
}

bool _accepted(Map<String, dynamic> membership) =>
    membership['member'] == true &&
    (membership['status'] == null || membership['status'] == 'ACCEPTED');

bool _accessDenied(Object error) =>
    error is ServerException && [403, 404, 410].contains(error.statusCode);

class _OfflineRidePacksScreenState extends State<OfflineRidePacksScreen>
    with WidgetsBindingObserver {
  Timer? _retry;
  bool _checking = false;
  final _denied = <String>{};
  String? _storageError;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) => _checkMemberships());
    _retry =
        Timer.periodic(const Duration(seconds: 30), (_) => _checkMemberships());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _checkMemberships();
  }

  bool get _visible =>
      mounted &&
      ModalRoute.of(context)?.isCurrent == true &&
      WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;

  Future<void> _checkMemberships() async {
    if (_checking || !_visible) return;
    _checking = true;
    try {
      final store = await OfflinePackStorage.open(ApiService.baseUrl);
      for (final pack in await _list) {
        if (!_visible) return;
        store.checkSession();
        try {
          if (_accepted(await ApiService.membership(pack.rideId))) {
            if (mounted && _denied.contains(pack.rideId)) {
              setState(() => _denied.remove(pack.rideId));
            }
            continue;
          }
        } catch (error) {
          if (!_accessDenied(error)) {
            // Retain the saved plan without connectivity.
            return;
          }
        }
        if (!mounted) return;
        setState(() => _denied.add(pack.rideId));
        await store.remove(pack.rideId);
        if (mounted) {
          setState(() {
            _storageError = null;
            _list = _load();
          });
        }
      }
    } catch (_) {
      if (mounted) {
        setState(() => _storageError =
            'Could not update offline storage. Reopen this list to try again.');
      }
    } finally {
      _checking = false;
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _retry?.cancel();
    super.dispose();
  }

  late Future<List<OfflineRidePack>> _list = _load();
  Future<List<OfflineRidePack>> _load() async {
    final store = await OfflinePackStorage.open(ApiService.baseUrl);
    final packs = (await store.list()).map(OfflineRidePack.decode).toList();
    return packs..sort((a, b) => b.savedAt.compareTo(a.savedAt));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Offline ride packs')),
      body: FutureBuilder<List<OfflineRidePack>>(
          future: _list,
          builder: (context, snapshot) {
            if (snapshot.hasError) {
              return Center(child: Text(friendlyError(snapshot.error!)));
            }
            if (!snapshot.hasData) {
              return const Center(child: CircularProgressIndicator());
            }
            final packs = snapshot.requireData
                .where((pack) => !_denied.contains(pack.rideId));
            if (_storageError != null) {
              return Center(child: Text(_storageError!));
            }
            if (packs.isEmpty) {
              return const Padding(
                  padding: EdgeInsets.all(24),
                  child: Text(
                      'No packs saved on this device. Open a ride you joined and choose Prepare offline ride pack before leaving coverage.'));
            }
            return ListView(children: [
              for (final p in packs)
                ListTile(
                    leading: const Icon(Icons.offline_pin_outlined),
                    title: Text(p.title),
                    subtitle: Text(
                        '${p.stops.length} stops · Saved ${_age(p.savedAt)}'),
                    onTap: () async {
                      await Navigator.push(
                          context,
                          MaterialPageRoute(
                              builder: (_) =>
                                  OfflineRidePackScreen(rideId: p.rideId)));
                      if (mounted) {
                        setState(() {
                          _list = _load();
                        });
                      }
                    })
            ]);
          }));
}

class OfflineRidePackScreen extends StatefulWidget {
  final String rideId;
  const OfflineRidePackScreen({super.key, required this.rideId});
  @override
  State<OfflineRidePackScreen> createState() => _OfflineRidePackScreenState();
}

class _OfflineRidePackScreenState extends State<OfflineRidePackScreen>
    with WidgetsBindingObserver {
  OfflinePackStorage? _store;
  final _origin = ApiService.baseUrl;
  OfflineRidePack? _saved;
  RideModel? _latest;
  List<EmergencyContactModel> _contacts = [];
  final Set<String> _chosen = {};
  String? _error, _contactsError, _message;
  bool _reading = true, _checking = false, _writing = false, _revoked = false;
  DateTime _checked = DateTime.now();
  Timer? _retry;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _open();
    // The user may regain coverage without leaving the screen. A resume or
    // explicit check runs immediately; this retry also works with no OS event.
    _retry = Timer.periodic(const Duration(seconds: 30), (_) {
      if (!_revoked &&
          ModalRoute.of(context)?.isCurrent == true &&
          WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) {
        _refresh();
      }
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _retry?.cancel();
    super.dispose();
  }

  Future<void> _open() async {
    try {
      final store = await OfflinePackStorage.open(_origin);
      final encoded = await store.read(widget.rideId);
      final saved = encoded == null ? null : OfflineRidePack.decode(encoded);
      if (!mounted) return;
      setState(() {
        _store = store;
        _saved = saved;
        _reading = false;
        _chosen.addAll(saved?.contacts.map((c) => c.id) ?? []);
      });
      await _refresh();
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = friendlyError(e);
          _reading = false;
        });
      }
    }
  }

  Future<void> _refresh() async {
    final store = _store;
    if (store == null || _checking || _writing || _revoked) return;
    setState(() {
      _checking = true;
      _error = null;
    });
    try {
      store.checkSession();
      if (ApiService.baseUrl != _origin) {
        throw const FormatException('Reopen the pack for this server.');
      }
      final membership = await ApiService.membership(widget.rideId);
      if (!_accepted(membership)) {
        throw ServerException('You no longer have access to this ride.', 403);
      }
      final ride = await ApiService.getRide(widget.rideId);
      if (ride.id != widget.rideId) {
        throw const FormatException('The server returned a different ride.');
      }
      OfflineRidePack.prepare(ride, [], DateTime.now());
      List<EmergencyContactModel> contacts = [];
      String? contactsError;
      try {
        contacts = await ApiService.listEmergencyContacts();
      } catch (e) {
        // Keep the previous saved contact selection intact on a partial refresh.
        contacts = _saved?.contacts ?? [];
        contactsError =
            'Contact list unavailable. Previously saved numbers may be out of date.';
      }
      store.checkSession();
      if (!mounted) return;
      setState(() {
        _latest = ride;
        _contacts = contacts;
        _contactsError = contactsError;
        _chosen.removeWhere((id) => !contacts.any((c) => c.id == id));
        _checked = DateTime.now().toUtc();
        _message = null;
      });
    } catch (e) {
      final denied = _accessDenied(e);
      if (denied) {
        if (mounted) {
          setState(() {
            _revoked = true;
            _saved = null;
            _latest = null;
            _contacts = [];
            _chosen.clear();
          });
        }
        try {
          await store.remove(widget.rideId);
        } catch (failure) {
          if (mounted) setState(() => _error = friendlyError(failure));
          return;
        }
      }
      if (mounted) {
        setState(() {
          _latest = null;
          _error = denied
              ? 'This ride is no longer available to you. Its offline pack has been removed.'
              : friendlyError(e);
        });
      }
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  OfflineRidePack get _candidate => OfflineRidePack.prepare(_latest!,
      _contacts.where((c) => _chosen.contains(c.id)).toList(), _checked);

  Future<void> _save() async {
    if (_latest == null || _writing || _checking) return;
    final preview = _candidate;
    await _refresh();
    if (!mounted || _latest == null) return;
    final pack = _candidate;
    if (pack.revision != preview.revision ||
        pack.changesFrom(preview).isNotEmpty) {
      setState(() => _message =
          'The pack changed during preparation. Review the latest details before saving.');
      return;
    }
    setState(() => _writing = true);
    try {
      await _store!.write(widget.rideId, pack.encoded);
      if (mounted) {
        setState(() {
          _saved = pack;
          _message = 'Offline pack saved.';
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _writing = false);
    }
  }

  Future<void> _delete() async {
    final remove = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: const Text('Delete this offline pack?'),
                content: const Text(
                    'The route and its selected contacts will be removed from this device.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Keep pack')),
                  FilledButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      child: const Text('Delete'))
                ]));
    if (remove != true || !mounted || _writing) return;
    setState(() => _writing = true);
    try {
      await _store!.remove(widget.rideId);
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        setState(() {
          _writing = false;
          _error = friendlyError(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final saved = _saved, online = _latest == null ? null : _candidate;
    final changes = saved != null && online != null
        ? online.changesFrom(saved)
        : <String>[];
    return Scaffold(
        appBar: AppBar(title: const Text('Offline ride pack')),
        body: _reading
            ? const Center(child: CircularProgressIndicator())
            : ListView(padding: const EdgeInsets.all(18), children: [
                if (saved != null) ...[
                  Text('Saved on this device',
                      style: Theme.of(context).textTheme.titleLarge),
                  Text(
                      'Saved ${_age(saved.savedAt)} · ${_stamp(saved.savedAt)} · ${saved.bytes} bytes'),
                  _PackContents(pack: saved),
                ],
                if (_error != null)
                  Padding(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      child: Text(
                          '${_error!}${saved != null ? ' Showing your saved copy.' : ''}',
                          semanticsLabel: 'Offline pack check: $_error')),
                if (_checking) const LinearProgressIndicator(),
                if (!_revoked && _store != null)
                  OutlinedButton.icon(
                      onPressed: _checking || _writing ? null : _refresh,
                      icon: const Icon(Icons.refresh),
                      label: const Text('Check for changes')),
                if (online != null) ...[
                  if (saved == null)
                    _PackContents(pack: online)
                  else if (changes.isNotEmpty ||
                      online.revision != saved.revision)
                    ExpansionTile(
                        title: const Text('Review updated pack'),
                        subtitle: Text(changes.isEmpty
                            ? 'New server revision'
                            : changes.join(' · ')),
                        children: [_PackContents(pack: online)])
                  else
                    Text(
                        'Saved plan matches the version checked at ${_stamp(_checked)}.'),
                  Text('Choose contacts to keep on this device',
                      style: Theme.of(context).textTheme.titleMedium),
                  if (_contactsError != null) Text(_contactsError!),
                  if (_contacts.isEmpty && _contactsError == null)
                    const Text(
                        'No emergency contacts available. You can save the itinerary alone.'),
                  for (final c in _contacts)
                    CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        value: _chosen.contains(c.id),
                        title: Text(c.name),
                        subtitle: Text(c.phoneNumber),
                        onChanged: _checking || _writing
                            ? null
                            : (v) => setState(() {
                                  if (v == true) {
                                    _chosen.add(c.id);
                                  } else {
                                    _chosen.remove(c.id);
                                  }
                                })),
                  Text(
                      '${online.stops.length} stops · ${online.briefing.isEmpty && online.description.isEmpty ? 'No organizer briefing' : 'Briefing included'} · ${online.contacts.length} selected contacts · ${online.bytes} bytes'),
                  FilledButton(
                      onPressed: _checking ||
                              _writing ||
                              (saved != null &&
                                  changes.isEmpty &&
                                  online.revision == saved.revision)
                          ? null
                          : _save,
                      child: Text(saved == null
                          ? 'Save on this device'
                          : 'Replace saved pack')),
                ],
                if (_message != null) Text(_message!),
                if (saved != null)
                  TextButton(
                      onPressed: _writing || _checking ? null : _delete,
                      child: const Text('Delete offline pack')),
              ]));
  }
}

class _PackContents extends StatelessWidget {
  final OfflineRidePack pack;
  const _PackContents({required this.pack});
  @override
  Widget build(BuildContext context) {
    final date = DateTime.tryParse(pack.departure ?? '');
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(pack.title, style: Theme.of(context).textTheme.titleLarge),
      Text('Ride status in this copy: ${pack.status}'),
      if (date != null) Text('Departure: ${_stamp(date)}'),
      Text(
          'Plan version: ${pack.revision ?? 'Organizer timestamp unavailable'}'),
      Text(
          'Coverage: ${pack.stops.first.name} to ${pack.stops.last.name}, ${pack.stops.length} organizer stops.'),
      const Text(
          'Lines show stop order only. Road maps, turn-by-turn directions and live rider locations require a connection.'),
      SizedBox(
          height: 100,
          width: double.infinity,
          child: CustomPaint(painter: _StopSketch(pack.stops))),
      for (final (i, s) in pack.stops.indexed)
        Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: SelectableText(
                '${i + 1}. ${s.name}\n${s.latitude.toStringAsFixed(5)}, ${s.longitude.toStringAsFixed(5)}${s.stopPlan.isEmpty ? '' : '\n${stopPlanSummary(s.stopPlan)}'}')),
      if (pack.description.isNotEmpty) Text(pack.description),
      if (pack.briefing.isNotEmpty) BriefingSummary(pack.briefing),
      for (final c in pack.contacts)
        SelectableText('${c.name} · ${c.phoneNumber}'),
    ]);
  }
}

class _StopSketch extends CustomPainter {
  final List<WaypointModel> stops;
  _StopSketch(this.stops);
  @override
  void paint(Canvas canvas, Size size) {
    // Unwrap the antimeridian before fitting the organizer's ordered points.
    final x = <double>[], y = <double>[];
    final longitudeScale = math.cos(stops.first.latitude * math.pi / 180);
    var lon = stops.first.longitude;
    for (final s in stops) {
      lon += (s.longitude - lon + 180) % 360 - 180;
      x.add(lon * longitudeScale);
      y.add(-s.latitude);
    }
    final minX = x.reduce(math.min), minY = y.reduce(math.min);
    final dx = x.reduce(math.max) - minX, dy = y.reduce(math.max) - minY;
    final scale = math.min((size.width - 32) / math.max(dx, 0.000001),
        (size.height - 24) / math.max(dy, 0.000001));
    final points = [
      for (var i = 0; i < x.length; i++)
        Offset((size.width - dx * scale) / 2 + (x[i] - minX) * scale,
            (size.height - dy * scale) / 2 + (y[i] - minY) * scale)
    ];
    final ink = Paint()
      ..color = const Color(0xff276a68)
      ..strokeWidth = 2;
    for (var i = 1; i < points.length; i++) {
      canvas.drawLine(points[i - 1], points[i], ink);
    }
    for (final p in points) {
      canvas.drawCircle(p, 4, ink);
    }
  }

  @override
  bool shouldRepaint(_StopSketch old) => old.stops != stops;
}
