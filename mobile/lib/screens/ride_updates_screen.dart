import 'dart:async';
import 'package:flutter/material.dart';
import '../core/errors/exceptions.dart';
import '../core/storage/secure_storage.dart';
import '../models/ride_model.dart';
import '../services/api_service.dart';
import '../services/geocoding_service.dart';
import '../services/ride_update_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import '../widgets/ride_briefing_fields.dart';

class RideUpdateChanges extends StatelessWidget {
  final RideUpdate update;
  const RideUpdateChanges(this.update, {super.key});
  @override
  Widget build(BuildContext context) =>
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(
            '${update.cancelled ? 'Ride cancelled' : 'Plan changed'} · Version ${update.version}',
            style: Theme.of(context).textTheme.titleMedium),
        Text(shortDate(update.at)),
        for (final c in update.changes)
          Padding(
              padding: const EdgeInsets.only(top: 6),
              child:
                  Text('${c.label}\nPrevious: ${c.before}\nNew: ${c.after}')),
        if (update.reminded != null)
          Text('Reminder · ${shortDate(update.reminded)}'),
      ]);
}

Future<bool> reviewBeforeRideNavigation(BuildContext context, String rideId,
    {String action = 'Continue',
    bool Function(RideModel)? matchesItinerary,
    String? handoffSummary}) async {
  final api = RideUpdates(rideId), account = SecureStorage.sessionGeneration;
  bool visible() =>
      context.mounted &&
      ModalRoute.of(context)?.isCurrent == true &&
      account == SecureStorage.sessionGeneration &&
      (WidgetsBinding.instance.lifecycleState == null ||
          WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed);
  try {
    final ride = await api.currentRide();
    final feed = await api.get();
    if (!visible()) return false;
    if (matchesItinerary != null && !matchesItinerary(ride)) {
      showMessage(context,
          'The ordered stops changed. Refresh the ride and choose the route again.');
      return false;
    }
    final update = feed.latest;
    final cancelled = ride.status == 'CANCELLED' || update?.cancelled == true;
    final accepted = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: Text(cancelled
                    ? 'This ride was cancelled'
                    : 'Review the current ride plan'),
                scrollable: true,
                content: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(ride.title),
                      if (handoffSummary != null) Text(handoffSummary),
                      Text(rideDepartureLabel(ride)),
                      if (ride.waypoints.isNotEmpty)
                        Text('Meeting point: ${ride.waypoints.first.name}'),
                      if (ride.briefing.isNotEmpty)
                        BriefingSummary(ride.briefing),
                      if (update != null) ...[
                        const Divider(),
                        RideUpdateChanges(update)
                      ],
                    ]),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Back')),
                  if (!cancelled || update?.needsAck == true)
                    FilledButton(
                        onPressed: () => Navigator.pop(ctx, true),
                        child: Text(update?.needsAck == true
                            ? (cancelled
                                ? 'Acknowledge cancellation'
                                : 'Acknowledge and continue')
                            : action))
                ]));
    if (accepted != true || !visible()) return false;
    final checked = update?.needsAck == true
        ? await api.ack(update!.version)
        : await api.get();
    if (!visible()) return false;
    if (checked.latest?.version != update?.version ||
        checked.latest?.needsAck == true) {
      showMessage(context,
          'The plan changed. Review the latest version before continuing.');
      return false;
    }
    if (cancelled || checked.latest?.cancelled == true) return false;
    if (matchesItinerary != null) {
      final current = await api.currentRide();
      if (!visible()) return false;
      if (!matchesItinerary(current) ||
          current.status == 'CANCELLED' ||
          current.status == 'COMPLETED' ||
          current.updatedAt != ride.updatedAt) {
        showMessage(
            context, 'The ride changed. Refresh and review the current route.');
        return false;
      }
    }
    return true;
  } catch (e) {
    if (visible())
      showMessage(context,
          'Could not verify the current ride plan. ${friendlyError(e)}');
    return false;
  }
}

class RideUpdatesEntry extends StatefulWidget {
  final String rideId;
  final int refresh;
  final VoidCallback onChanged;
  const RideUpdatesEntry(
      {super.key,
      required this.rideId,
      required this.refresh,
      required this.onChanged});
  @override
  State<RideUpdatesEntry> createState() => _RideUpdatesEntryState();
}

class _RideUpdatesEntryState extends State<RideUpdatesEntry> {
  RideUpdateFeed? _feed;
  String? _error;
  int _version = 0;
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(RideUpdatesEntry old) {
    super.didUpdateWidget(old);
    if (old.refresh != widget.refresh || old.rideId != widget.rideId) _load();
  }

  Future<void> _load() async {
    final version = ++_version, account = SecureStorage.sessionGeneration;
    try {
      final feed = await RideUpdates(widget.rideId).get();
      if (mounted &&
          version == _version &&
          account == SecureStorage.sessionGeneration)
        setState(() {
          _feed = feed;
          _error = null;
        });
    } catch (e) {
      if (mounted && version == _version)
        setState(() {
          _feed = null;
          _error = 'Updates could not be verified';
        });
    }
  }

  @override
  Widget build(BuildContext context) {
    final update = _feed?.latest;
    return ListTile(
        contentPadding: EdgeInsets.zero,
        leading: Icon(update?.cancelled == true
            ? Icons.cancel_outlined
            : Icons.campaign_outlined),
        title: Text(update == null
            ? 'Ride plan updates'
            : update.cancelled
                ? 'Ride cancelled · version ${update.version}'
                : 'Plan changed · version ${update.version}'),
        subtitle: Text(_error ??
            (update == null
                ? 'View current briefing and update history'
                : update.needsAck
                    ? 'Read and acknowledge this update'
                    : update.acknowledged
                        ? 'Acknowledged'
                        : 'View announcement')),
        trailing: const Icon(Icons.chevron_right),
        onTap: () async {
          await Navigator.push(
              context,
              MaterialPageRoute(
                  builder: (_) => RideUpdatesScreen(rideId: widget.rideId)));
          if (mounted) widget.onChanged();
        });
  }
}

class RideUpdatesScreen extends StatefulWidget {
  final String rideId;
  const RideUpdatesScreen({super.key, required this.rideId});
  @override
  State<RideUpdatesScreen> createState() => _RideUpdatesScreenState();
}

class _RideUpdatesScreenState extends State<RideUpdatesScreen>
    with WidgetsBindingObserver {
  late final RideUpdates api = RideUpdates(widget.rideId);
  final int _account = SecureStorage.sessionGeneration;
  RideUpdateFeed? feed;
  RideModel? ride;
  List<RideUpdate> older = [];
  bool more = false, busy = false, active = true;
  int generation = 0;
  Timer? _poll;
  String? error;
  Map<String, String> names = {};
  bool get present =>
      mounted && active && _account == SecureStorage.sessionGeneration;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    _poll = Timer.periodic(const Duration(seconds: 20), (_) {
      if (present && !busy && ModalRoute.of(context)?.isCurrent == true)
        _load();
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    active = state == AppLifecycleState.resumed;
    generation++;
    if (!active) {
      setState(() {
        feed = null;
        ride = null;
        names = {};
        older = [];
        busy = false;
      });
    } else {
      _load();
    }
  }

  void _apply(RideUpdateFeed data) {
    final keepHistory = older.isNotEmpty &&
        feed?.latest?.version == data.latest?.version &&
        feed?.canManage == data.canManage;
    feed = data;
    if (!keepHistory) {
      more = data.hasMore;
      older = [];
    }
  }

  Future<void> _load() async {
    final g = ++generation;
    try {
      final info = await api.currentRide();
      final current = await api.get();
      if (!present || g != generation) return;
      setState(() {
        ride = info;
        _apply(current);
        error = null;
        names = {};
      });
      if (current.canManage && current.recipients.isNotEmpty) {
        List<dynamic> members;
        try {
          members = await ApiService.participants(widget.rideId);
        } on NetworkException {
          return;
        } on ServerException catch (e) {
          if ((e.statusCode ?? 500) >= 500) return;
          rethrow;
        }
        if (present && g == generation)
          setState(() => names = {
                for (final p in members)
                  if (p['user_id'] is String && p['full_name'] is String)
                    p['user_id']: p['full_name']
              });
      }
    } catch (e) {
      if (present && g == generation)
        setState(() {
          feed = null;
          ride = null;
          older = [];
          names = {};
          error = friendlyError(e);
        });
    }
  }

  Future<void> _action(Future<RideUpdateFeed> Function() send,
      {String? success}) async {
    if (busy || !present) return;
    final g = ++generation;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final result = await send();
      if (!present || g != generation) return;
      setState(() => _apply(result));
      if (success != null) showMessage(context, success);
      await _load();
    } catch (e) {
      if (present) {
        await _load();
        if (present)
          setState(() => error = e is ServerException && e.statusCode == 409
              ? 'This update changed. Review the current version.'
              : friendlyError(e));
      }
    } finally {
      if (present) setState(() => busy = false);
    }
  }

  Future<void> _previous() async {
    final last = older.isEmpty ? feed!.updates.last : older.last;
    final g = ++generation;
    setState(() => busy = true);
    try {
      final page = await api.get(before: last.version);
      if (present && g == generation)
        setState(() {
          older.addAll(page.updates);
          more = page.hasMore;
        });
    } catch (e) {
      if (present && g == generation) setState(() => error = friendlyError(e));
    } finally {
      if (present) setState(() => busy = false);
    }
  }

  Future<void> _cancel() async {
    var reason = '';
    final yes = await showDialog<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
            builder: (ctx, update) => AlertDialog(
                    title: const Text('Cancel this ride for everyone?'),
                    content: TextField(
                        maxLength: 300,
                        minLines: 2,
                        maxLines: 4,
                        decoration: const InputDecoration(
                            labelText: 'Reason shown to riders'),
                        onChanged: (s) => update(() => reason = s)),
                    actions: [
                      TextButton(
                          onPressed: () => Navigator.pop(ctx, false),
                          child: const Text('Keep ride')),
                      FilledButton(
                          onPressed: reason.trim().isEmpty
                              ? null
                              : () => Navigator.pop(ctx, true),
                          child: const Text('Publish cancellation'))
                    ])));
    if (yes == true && present) await _action(() => api.cancel(reason));
  }

  Future<void> _edit() async {
    if (busy) return;
    setState(() => busy = true);
    try {
      final raw = await api.rawRide();
      final membership = await ApiService.membership(widget.rideId);
      if (!present) return;
      final changed = await Navigator.push<bool>(
          context,
          MaterialPageRoute(
              builder: (_) => _EditPlan(
                  api: api,
                  raw: raw,
                  owner: raw['creator_id'] != null &&
                      raw['creator_id'] == membership['user_id'])));
      if (changed == true && present) await _load();
    } catch (e) {
      if (present) setState(() => error = friendlyError(e));
    } finally {
      if (present) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final current = feed, latest = current?.latest, r = ride;
    return Scaffold(
        appBar: AppBar(title: const Text('Ride plan updates'), actions: [
          IconButton(
              tooltip: 'Refresh plan updates',
              onPressed: busy ? null : _load,
              icon: const Icon(Icons.refresh))
        ]),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          if (error != null) Text(error!),
          if (busy || (current == null && error == null))
            const LinearProgressIndicator(),
          if (current != null && r != null) ...[
            Text(r.title, style: Theme.of(context).textTheme.titleLarge),
            Text(rideDepartureLabel(r)),
            if (r.waypoints.isNotEmpty)
              Text('Meet at ${r.waypoints.first.name}'),
            if (r.briefing.isNotEmpty) BriefingSummary(r.briefing),
            const Divider(),
            if (latest == null)
              const Text('No plan changes have been announced.'),
            if (latest != null) ...[
              RideUpdateChanges(latest),
              if (latest.needsAck)
                FilledButton(
                    onPressed: busy
                        ? null
                        : () => _action(() => api.ack(latest.version)),
                    child: Text(latest.cancelled
                        ? 'Acknowledge cancellation'
                        : 'I have read this change')),
              if (latest.acknowledged)
                const Text('You acknowledged this version.'),
              if (current.canManage) ...[
                const Divider(),
                Text(
                    '${current.outstanding} awaiting acknowledgment · ${current.recipients.length - current.outstanding} acknowledged'),
                for (final person in current.recipients.entries)
                  ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(names[person.key] ?? person.key),
                      subtitle: Text(person.value == null
                          ? 'Awaiting acknowledgment'
                          : 'Acknowledged · ${shortDate(person.value)}')),
                if (current.outstanding > 0)
                  OutlinedButton(
                      onPressed: busy ||
                              current.nextReminder?.isAfter(DateTime.now()) ==
                                  true
                          ? null
                          : () => _action(() => api.remind(latest.version),
                              success:
                                  'Reminder recorded for outstanding riders.'),
                      child: const Text('Remind outstanding riders')),
                if (current.nextReminder?.isAfter(DateTime.now()) == true)
                  Text(
                      'Next reminder available ${shortDate(current.nextReminder)}'),
              ]
            ],
            if (current.canManage &&
                ['PLANNED', 'PUBLISHED', 'ACTIVE'].contains(r.status)) ...[
              OutlinedButton(
                  onPressed: busy ? null : _edit,
                  child: const Text('Change ride plan')),
              TextButton(
                  onPressed: busy ? null : _cancel,
                  child: const Text('Cancel ride for everyone')),
            ],
            for (final u in [...current.updates.skip(1), ...older])
              Padding(
                  padding: const EdgeInsets.only(top: 16),
                  child: RideUpdateChanges(u)),
            if (more)
              TextButton(
                  onPressed: busy ? null : _previous,
                  child: const Text('Load older changes')),
          ]
        ]));
  }
}

class _EditPlan extends StatefulWidget {
  final RideUpdates api;
  final Map<String, dynamic> raw;
  final bool owner;
  const _EditPlan({required this.api, required this.raw, required this.owner});
  @override
  State<_EditPlan> createState() => _EditPlanState();
}

class _EditPlanState extends State<_EditPlan> {
  late final ride = RideModel.fromJson(widget.raw);
  GeocodingResult? _meeting;
  DateTime? _date;
  String? _error;
  bool _busy = false, _conflict = false;
  Future<void> _schedule() async {
    final now = DateTime.now(),
        last = DateTime.now().add(const Duration(days: 730));
    final initial = ride.date?.isAfter(now) == true && ride.date!.isBefore(last)
        ? ride.date!.toLocal()
        : now;
    final day = await showDatePicker(
        context: context,
        initialDate: initial,
        firstDate: DateTime(now.year, now.month, now.day),
        lastDate: last);
    if (!mounted || day == null) return;
    final time = await showTimePicker(
        context: context, initialTime: TimeOfDay.fromDateTime(initial));
    if (!mounted || time == null) return;
    final date = DateTime(day.year, day.month, day.day, time.hour, time.minute);
    if (!date.isAfter(now) ||
        date.hour != time.hour ||
        date.minute != time.minute) {
      setState(() => _error = 'Choose a future local departure.');
      return;
    }
    setState(() {
      _date = date;
      _error = null;
    });
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      await widget.api.savePlan(widget.raw,
          owner: widget.owner,
          meeting: _meeting == null
              ? null
              : {
                  'location_name': _meeting!.title,
                  'latitude': _meeting!.location.latitude,
                  'longitude': _meeting!.location.longitude
                },
          date: _date);
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted)
        setState(() {
          _error = friendlyError(e);
          _conflict = e is ServerException && e.statusCode == 409;
        });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Change ride plan')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        Text(
            'Current meeting point: ${ride.waypoints.firstOrNull?.name ?? 'Unspecified'}'),
        if (_meeting != null) Text('New meeting point: ${_meeting!.title}'),
        OutlinedButton(
            onPressed: _busy
                ? null
                : () async {
                    final p = await pickPlace(context, 'New meeting point');
                    if (mounted && p != null) setState(() => _meeting = p);
                  },
            child: const Text('Choose new meeting point')),
        if (widget.owner && ['PLANNED', 'PUBLISHED'].contains(ride.status)) ...[
          Text('Current departure: ${rideDepartureLabel(ride)}'),
          if (_date != null) Text('New departure: ${shortDate(_date)}'),
          OutlinedButton(
              onPressed: _busy ? null : _schedule,
              child: const Text('Change departure')),
        ],
        if (_error != null) Text(_error!),
        if (_conflict)
          TextButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Reload current plan')),
        FilledButton(
            onPressed: _busy || _conflict || (_date == null && _meeting == null)
                ? null
                : _save,
            child: const Text('Publish plan change')),
      ]));
}
