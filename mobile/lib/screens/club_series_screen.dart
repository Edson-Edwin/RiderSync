import 'dart:async';
import 'package:flutter/material.dart';
import '../core/network/request_id.dart';
import '../core/storage/secure_storage.dart';
import '../models/ride_model.dart';
import '../services/api_service.dart';
import '../services/club_service.dart';
import '../widgets/app_ui.dart';
import 'create_ride_screen.dart';

String _when(BuildContext context, DateTime instant) {
  final t = instant.toLocal(), material = MaterialLocalizations.of(context);
  return '${material.formatFullDate(t)} · ${TimeOfDay.fromDateTime(t).format(context)} ${t.timeZoneName}';
}

Future<DateTime?> _chooseDate(BuildContext context, {DateTime? current}) async {
  final now = DateTime.now(),
      suggested =
          current?.toLocal() ?? DateTime.now().add(const Duration(days: 7));
  final limit = DateTime(now.year + 5, 12, 31);
  final initial =
      suggested.isAfter(now) && suggested.isBefore(limit) ? suggested : now;
  final day = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateUtils.dateOnly(now),
      lastDate: limit);
  if (day == null || !context.mounted) return null;
  final clock = await showTimePicker(
      context: context, initialTime: TimeOfDay.fromDateTime(initial));
  if (clock == null || !context.mounted) return null;
  final date = DateTime(day.year, day.month, day.day, clock.hour, clock.minute);
  if (date.hour != clock.hour ||
      date.minute != clock.minute ||
      !date.isAfter(DateTime.now())) {
    showMessage(
        context, 'Choose a future time that exists in your local time zone.');
    return null;
  }
  return date;
}

Future<bool> _review(
        BuildContext context, String title, String message, String action,
        {Iterable<String> places = const []}) async =>
    await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: Text(title),
                scrollable: true,
                content: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(message),
                      if (places.isNotEmpty) ...[
                        const Divider(),
                        for (final p in places) Text(p)
                      ],
                    ]),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Back')),
                  FilledButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      child: Text(action))
                ])) ??
    false;

class ClubSeriesScreen extends StatefulWidget {
  final String clubId;
  const ClubSeriesScreen({super.key, required this.clubId});
  @override
  State<ClubSeriesScreen> createState() => _ClubSeriesScreenState();
}

class _ClubSeriesScreenState extends State<ClubSeriesScreen>
    with WidgetsBindingObserver {
  late final Clubs api = Clubs(widget.clubId);
  ClubWorkspace? _club;
  List<ClubSeries> _series = [];
  String? _error;
  int _generation = 0;
  final _account = SecureStorage.sessionGeneration;
  bool _busy = false, _active = true, _more = false;
  Timer? _timer;
  bool get present =>
      mounted && _active && _account == SecureStorage.sessionGeneration;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    _timer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (present && !_busy && ModalRoute.of(context)?.isCurrent == true)
        _load();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    _generation++;
    if (_active)
      _load();
    else
      setState(() {
        _club = null;
        _series = [];
        _busy = false;
      });
  }

  Future<void> _load({bool append = false}) async {
    final g = ++_generation;
    final cursor = append && _series.isNotEmpty ? _series.last.id : null;
    try {
      final club = await api.read();
      final batch =
          club.accepted ? await api.series(before: cursor) : <ClubSeries>[];
      if (present && g == _generation)
        setState(() {
          _club = club;
          _series = [
            if (append && club.accepted) ..._series,
            ...batch
                .where((s) => !append || !_series.any((old) => old.id == s.id))
          ];
          _more = batch.length == 30;
          _error = null;
        });
    } catch (e) {
      if (present && g == _generation)
        setState(() {
          _series = [];
          _club = null;
          _error = friendlyError(e);
        });
    }
  }

  Future<void> _older() async {
    setState(() => _busy = true);
    try {
      await _load(append: true);
    } finally {
      if (present) setState(() => _busy = false);
    }
  }

  Future<void> _change(
      ClubSeries series, ClubOccurrence slot, String action) async {
    if (_busy) return;
    if (action == 'copy') {
      if (!await _review(
              context,
              'Copy this club date?',
              '${series.title}\n${_when(context, slot.departure)}\n\nReview the named places in a private account draft. You choose when to publish and whom to invite.',
              'Open planner') ||
          !present) return;
    }
    DateTime? newDate;
    if (action == 'reschedule') {
      newDate = await _chooseDate(context, current: slot.departure);
      if (newDate == null || !present) return;
      if (!await _review(
              context,
              'Move this club date?',
              'From ${_when(context, slot.departure)} to ${_when(context, newDate)}. Changes apply only to this weekly plan.',
              'Move this date') ||
          !present) return;
    } else if (action == 'skip' || action == 'restore') {
      final verb = action == 'skip' ? 'Skip' : 'Restore';
      if (!await _review(
              context,
              '$verb this club date?',
              '${_when(context, slot.departure)}. Rides already published from this plan stay on their own schedule.',
              '$verb date') ||
          !present) return;
    }
    final g = ++_generation;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (action == 'copy') {
        final draft = await api.draft(series, slot);
        if (present && g == _generation)
          await Navigator.push(
              context,
              MaterialPageRoute(
                  builder: (_) => CreateRideScreen(clubDraft: draft)));
      } else {
        await api.exception(series, slot,
            status: action == 'skip' ? 'SKIPPED' : 'PLANNED',
            rescheduled: newDate);
      }
      if (present && g == _generation) await _load();
    } catch (e) {
      if (present && g == _generation) {
        await _load();
        if (present) setState(() => _error = friendlyError(e));
      }
    } finally {
      if (present) setState(() => _busy = false);
    }
  }

  Future<void> _new() async {
    await Navigator.push(
        context, MaterialPageRoute(builder: (_) => _CreateSeries(api: api)));
    if (present) _load();
  }

  @override
  Widget build(BuildContext context) {
    final club = present ? _club : null;
    return Scaffold(
        appBar: AppBar(title: const Text('Weekly ride plans'), actions: [
          IconButton(
              tooltip: 'Refresh weekly plans',
              onPressed: _busy ? null : _load,
              icon: const Icon(Icons.refresh))
        ]),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          if (_error != null) Text(_error!),
          if (_busy || (club == null && _error == null))
            const LinearProgressIndicator(),
          if (club != null && !club.accepted)
            const Text('Join this club to see its weekly plans.'),
          if (club?.accepted == true) ...[
            if (_series.isEmpty) const Text('No weekly ride plans yet.'),
            for (final series in _series)
              ExpansionTile(
                  key: PageStorageKey(series.id),
                  tilePadding: EdgeInsets.zero,
                  title: Text(series.title),
                  subtitle: Text('${series.dates.length} planned dates'),
                  children: [
                    for (final slot in series.dates)
                      ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(_when(context, slot.departure)),
                          subtitle: Text(
                              'Week ${slot.number} · ${slot.status == 'SKIPPED' ? 'Skipped' : 'Planned'}'),
                          trailing: club!.manager
                              ? PopupMenuButton<String>(
                                  enabled: !_busy,
                                  tooltip: 'Manage week ${slot.number}',
                                  onSelected: (v) => _change(series, slot, v),
                                  itemBuilder: (_) => [
                                        if (slot.status == 'PLANNED') ...[
                                          if (slot.departure
                                              .isAfter(DateTime.now()))
                                            const PopupMenuItem(
                                                value: 'copy',
                                                child: Text(
                                                    'Copy to private draft')),
                                          const PopupMenuItem(
                                              value: 'reschedule',
                                              child: Text('Move this date')),
                                          const PopupMenuItem(
                                              value: 'skip',
                                              child: Text('Skip this date')),
                                        ] else ...[
                                          if (slot.departure
                                              .isAfter(DateTime.now()))
                                            const PopupMenuItem(
                                                value: 'restore',
                                                child:
                                                    Text('Restore this date')),
                                          const PopupMenuItem(
                                              value: 'reschedule',
                                              child:
                                                  Text('Restore on a new date'))
                                        ]
                                      ])
                              : null),
                  ]),
            if (_more)
              TextButton(
                  onPressed: _busy ? null : _older,
                  child: const Text('Load earlier weekly plans')),
            if (club!.manager)
              FilledButton.icon(
                  onPressed: _busy ? null : _new,
                  icon: const Icon(Icons.add),
                  label: const Text('Schedule weekly rides')),
          ]
        ]));
  }
}

class _CreateSeries extends StatefulWidget {
  final Clubs api;
  const _CreateSeries({required this.api});
  @override
  State<_CreateSeries> createState() => _CreateSeriesState();
}

class _CreateSeriesState extends State<_CreateSeries> {
  RideModel? _source;
  DateTime? _first;
  int _weeks = 4;
  String? _error, _signature, _key;
  bool _busy = false;
  final int _account = SecureStorage.sessionGeneration;
  Future<void> _save() async {
    final r = _source, first = _first;
    if (r == null || first == null || !first.isAfter(DateTime.now())) {
      setState(() =>
          _error = 'Choose one of your rides and a future first departure.');
      return;
    }
    if (!await _review(
            context,
            'Create weekly club plan?',
            'Use “${r.title}” for $_weeks weekly dates on the India club calendar, starting ${_when(context, first)}. Its named stops and coordinates can be reused by club organizers. Past ride attendance and invitations are excluded.',
            'Create weekly plan',
            places: r.waypoints.map((p) =>
                '${p.order + 1}. ${p.name} · ${p.latitude.toStringAsFixed(5)}, ${p.longitude.toStringAsFixed(5)}')) ||
        !mounted) return;
    if (_account != SecureStorage.sessionGeneration) return;
    final sig = '${r.id}|${first.toIso8601String()}|$_weeks';
    if (sig != _signature) {
      _signature = sig;
      _key = newRequestId();
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.schedule(r.id, first, _weeks, _key!);
      if (mounted && _account == SecureStorage.sessionGeneration)
        Navigator.pop(context);
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Schedule weekly rides')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        ListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Ride to reuse'),
            subtitle: Text(_source?.title ?? 'Choose a ride you own'),
            trailing: const Icon(Icons.chevron_right),
            onTap: _busy
                ? null
                : () async {
                    final r = await Navigator.push<RideModel>(
                        context,
                        MaterialPageRoute(
                            builder: (_) => const SourceRidePicker()));
                    if (mounted && r != null) setState(() => _source = r);
                  }),
        ListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('First departure'),
            subtitle: Text(_first == null
                ? 'Choose local date and time'
                : _when(context, _first!)),
            trailing: const Icon(Icons.calendar_today),
            onTap: _busy
                ? null
                : () async {
                    final date = await _chooseDate(context, current: _first);
                    if (mounted && date != null) setState(() => _first = date);
                  }),
        DropdownButtonFormField<int>(
            initialValue: _weeks,
            decoration: const InputDecoration(labelText: 'Weekly occurrences'),
            items: [
              for (var n = 1; n <= 12; n++)
                DropdownMenuItem(value: n, child: Text('$n'))
            ],
            onChanged: _busy
                ? null
                : (n) {
                    if (n != null) setState(() => _weeks = n);
                  }),
        const SizedBox(height: 16),
        if (_error != null) Text(_error!),
        FilledButton(
            onPressed: _busy ? null : _save,
            child: Text(_busy ? 'Saving…' : 'Review weekly plan')),
      ]));
}

class SourceRidePicker extends StatefulWidget {
  const SourceRidePicker({super.key});
  @override
  State<SourceRidePicker> createState() => _SourceRidesState();
}

class _SourceRidesState extends State<SourceRidePicker> {
  final _query = TextEditingController();
  List<RideModel> _rides = [];
  final int _account = SecureStorage.sessionGeneration;
  String? _user, _error;
  bool _busy = true, _more = false;
  int _page = 0, _generation = 0;
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  Future<void> _load({bool next = false}) async {
    final g = ++_generation, n = next ? _page + 1 : 0;
    setState(() {
      _busy = true;
      _error = null;
      if (!next) {
        _rides = [];
        _more = false;
      }
    });
    try {
      _user ??= (await ApiService.getProfile()).id;
      final list = await ApiService.listRides(
          page: n, limit: 20, search: _query.text.trim(), view: 'mine');
      if (mounted &&
          _account == SecureStorage.sessionGeneration &&
          g == _generation)
        setState(() {
          _page = n;
          _more = list.length == 20;
          _rides = [
            if (next) ..._rides,
            ...list.where((r) =>
                r.creatorId == _user &&
                (!next || !_rides.any((old) => old.id == r.id)))
          ];
        });
    } catch (e) {
      if (mounted && g == _generation)
        setState(() => _error = friendlyError(e));
    } finally {
      if (mounted && g == _generation) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Choose one of your rides')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        TextField(
            controller: _query,
            textInputAction: TextInputAction.search,
            onSubmitted: (_) => _load(),
            decoration: InputDecoration(
                labelText: 'Search by ride name',
                suffixIcon: IconButton(
                    tooltip: 'Search rides',
                    onPressed: _load,
                    icon: const Icon(Icons.search)))),
        if (_busy) const LinearProgressIndicator(),
        if (_error != null) Text(_error!),
        if (!_busy && _rides.isEmpty && _error == null)
          const Text('No rides you own on this page.'),
        for (final r in _rides)
          ListTile(
              title: Text(r.title),
              subtitle: Text(rideDepartureLabel(r)),
              onTap: () => Navigator.pop(context, r)),
        if (_more)
          OutlinedButton(
              onPressed: _busy ? null : () => _load(next: true),
              child: const Text('Load more rides')),
      ]));
}
