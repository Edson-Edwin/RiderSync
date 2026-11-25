import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/errors/exceptions.dart';
import '../services/ride_draft_service.dart';
import '../core/network/request_id.dart';
import '../models/ride_model.dart';
import '../services/geocoding_service.dart';
import '../providers/app_providers.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import 'ride_details_screen.dart';
import '../widgets/ride_briefing_fields.dart';
import '../models/ride_briefing.dart';

class _DraftStop {
  final String id;
  String name, subtitle;
  double? latitude, longitude;
  Map<String, dynamic> plan;
  _DraftStop.fromJson(Map raw)
      : id = raw['id'] as String? ?? newRequestId(),
        name = raw['name'] as String? ?? '',
        subtitle = '',
        latitude = (raw['latitude'] as num?)?.toDouble(),
        longitude = (raw['longitude'] as num?)?.toDouble(),
        plan = Map<String, dynamic>.from(raw['stop_plan'] ?? {});
  _DraftStop.fromPlace(GeocodingResult place)
      : id = newRequestId(),
        name = place.title,
        subtitle = place.subtitle,
        latitude = place.location.latitude,
        longitude = place.location.longitude,
        plan = {};
  void select(GeocodingResult place) {
    name = place.title;
    subtitle = place.subtitle;
    latitude = place.location.latitude;
    longitude = place.location.longitude;
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'latitude': latitude,
        'longitude': longitude,
        'stop_plan': plan
      };
}

class CreateRideScreen extends ConsumerStatefulWidget {
  final GeocodingResult? start, destination;
  final DateTime Function() now;
  final RideModel? template;
  final Map<String, dynamic>? clubDraft;
  const CreateRideScreen(
      {super.key,
      this.start,
      this.destination,
      this.template,
      this.clubDraft,
      this.now = DateTime.now});
  @override
  ConsumerState<CreateRideScreen> createState() => _CreateRideScreenState();
}

class _CreateRideScreenState extends ConsumerState<CreateRideScreen>
    with WidgetsBindingObserver {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController(),
      _description = TextEditingController();
  final List<_DraftStop> _stops = [];
  Map<String, dynamic> _briefing = {};
  DateTime? _date;
  bool _private = false, _busy = false, _immediate = false;
  final _departureField = GlobalKey();
  String _vehicle = 'motorcycle';
  String? _error, _departureError;
  String? get _scheduleError =>
      !_immediate && (_date == null || !_date!.isAfter(widget.now()))
          ? 'Choose a departure time in the future.'
          : null;

  void _showDepartureError(String message) {
    setState(() {
      _error = null;
      _departureError = message;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final field = _departureField.currentContext;
      if (field != null) Scrollable.ensureVisible(field, alignment: 0.35);
    });
  }

  late final RideDraftService _drafts;
  Map<String, dynamic> _base = emptyRideDraft();
  String _day = '', _time = '';
  bool _opening = true, _leaving = false, _seedPending = false;
  bool get _locked => _busy || _opening || _drafts.locked;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _drafts = RideDraftService(() {
      if (mounted && !_leaving) setState(() {});
    });
    unawaited(_open());
  }

  Future<void> _open() async {
    await _drafts.open();
    if (!mounted || _leaving) return;
    _restore(_drafts.draft ?? emptyRideDraft());
    _seedPending = widget.clubDraft != null ||
        widget.template != null ||
        widget.start != null ||
        widget.destination != null;
    if (_seedPending &&
        _drafts.ready &&
        _drafts.draft == null &&
        !_drafts.locked &&
        !_drafts.conflict) _useSeed();
    setState(() => _opening = false);
  }

  void _useSeed() {
    final template = widget.template;
    final value = widget.clubDraft ??
        (template == null
            ? {
                ...emptyRideDraft(),
                'waypoints': [
                  if (widget.start != null)
                    _DraftStop.fromPlace(widget.start!).toJson(),
                  if (widget.destination != null)
                    _DraftStop.fromPlace(widget.destination!).toJson(),
                ]
              }
            : copyRideTemplate(template));
    _restore(value);
    if (widget.clubDraft?['scheduled_at'] != null)
      _date = DateTime.parse(value['scheduled_at']).toLocal();
    _seedPending = false;
    _drafts.edit(_snapshot());
  }

  void _restore(Map<String, dynamic> data) {
    _base = {...emptyRideDraft(), ...data};
    _title.text = _base['title'] ?? '';
    _description.text = _base['description'] ?? '';
    _private = _base['privacy'] == 'PRIVATE';
    _vehicle = _base['vehicle_profile'] ?? 'motorcycle';
    _immediate = _base['departure_mode'] == 'IMMEDIATE';
    _day = _base['departure_date'] ?? '';
    _time = _base['departure_time'] ?? '';
    _date = (_day.isEmpty || _time.isEmpty)
        ? null
        : DateTime.tryParse('${_day}T$_time');
    if (_date != null &&
        _date!.toIso8601String().substring(0, 16) != '${_day}T$_time')
      _date = null;
    if (_day.isEmpty &&
        _time.isEmpty &&
        data['departure_date'] == null &&
        data['departure_time'] == null) {
      final scheduled =
          DateTime.tryParse(data['scheduled_at'] ?? '')?.toLocal();
      if (scheduled != null) {
        _date = scheduled;
        _day = scheduled.toIso8601String().substring(0, 10);
        _time = scheduled.toIso8601String().substring(11, 16);
      }
    }
    _briefing = Map<String, dynamic>.from(_base['briefing'] ?? {});
    _stops
      ..clear()
      ..addAll((_base['waypoints'] as List? ?? [])
          .map((v) => _DraftStop.fromJson(v)));
    _error = null;
    _departureError = null;
  }

  Map<String, dynamic> _snapshot() => {
        ..._base,
        'title': _title.text,
        'description': _description.text,
        'privacy': _private ? 'PRIVATE' : 'PUBLIC',
        'vehicle_profile': _vehicle,
        'departure_mode': _immediate ? 'IMMEDIATE' : 'SCHEDULED',
        'departure_date': _day,
        'departure_time': _time,
        'scheduled_at': _immediate ? null : _date?.toUtc().toIso8601String(),
        'briefing': _briefing,
        'waypoints': [for (final stop in _stops) stop.toJson()]
      };
  void _edit(VoidCallback change) {
    setState(change);
    _drafts.edit(_snapshot());
  }

  Future<bool> _confirm(String title, String message, String action) async =>
      await showDialog<bool>(
          context: context,
          builder: (ctx) =>
              AlertDialog(title: Text(title), content: Text(message), actions: [
                TextButton(
                    onPressed: () => Navigator.pop(ctx, false),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () => Navigator.pop(ctx, true),
                    child: Text(action))
              ])) ??
      false;
  Future<void> _recover(
      {bool useAccount = false, bool usePhone = false}) async {
    if (useAccount &&
        !await _confirm(
            'Load the account draft?',
            'This replaces the phone copy. Check your rides for any unconfirmed publication.',
            'Load account draft')) return;
    if (usePhone &&
        !await _confirm(
            _drafts.deleting
                ? 'Discard the account draft?'
                : 'Replace the account draft?',
            _drafts.deleting
                ? 'Delete the version shown in the conflict notice.'
                : 'Replace the account version shown in the conflict notice with your phone copy.',
            _drafts.deleting ? 'Discard draft' : 'Keep phone copy')) return;
    if (!mounted) return;
    setState(() => _opening = true);
    await _drafts.reconcile(useAccount: useAccount, usePhone: usePhone);
    if (!mounted) return;
    _restore(_drafts.draft ?? emptyRideDraft());
    setState(() => _opening = false);
  }

  Future<void> _discard() async {
    if (!await _confirm(
            'Discard this draft?',
            'Remove the saved plan from your account and this phone.',
            'Discard draft') ||
        !mounted) return;
    setState(() => _opening = true);
    try {
      await _drafts.discard();
      if (mounted) _restore(_drafts.draft ?? emptyRideDraft());
    } catch (e) {
      if (mounted) _error = friendlyError(e);
    } finally {
      if (mounted) setState(() => _opening = false);
    }
  }

  Future<void> _replaceSeed() async {
    if (await _confirm(
            'Replace the current draft?',
            'The account draft already contains a plan. Replace it with this route?',
            'Use this route') &&
        mounted) {
      setState(_useSeed);
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) {
      _drafts.leave();
    } else if (!_opening &&
        !_busy &&
        _drafts.ready &&
        _drafts.current &&
        _drafts.networkError &&
        !_drafts.conflict &&
        _drafts.pendingPublish == null) {
      unawaited(_recover());
    }
  }

  @override
  void dispose() {
    _leaving = true;
    WidgetsBinding.instance.removeObserver(this);
    _drafts.leave();
    _title.dispose();
    _description.dispose();
    super.dispose();
  }

  String get _nextStopLabel => switch (_stops.length) {
        0 => 'Choose starting point',
        1 => 'Choose destination',
        _ => 'Add stopover',
      };

  Future<void> _chooseStop(String label, {int? index}) async {
    _DraftStop? row = index == null ? null : _stops[index];
    final original = row?.toJson();
    final place = await pickPlace(context, label,
        initialQuery: row?.latitude == null ? row?.name ?? '' : '',
        onQuery: (text) {
      if (!mounted || _locked) return;
      _edit(() {
        if (row == null) {
          row = _DraftStop.fromJson({});
          _stops.insert(
              _stops.length < 2 ? _stops.length : _stops.length - 1, row!);
        }
        final target = row!;
        target.name = text;
        target.latitude = null;
        target.longitude = null;
        target.subtitle = '';
      });
    });
    if (!mounted) return;
    if (place != null) {
      _edit(() {
        if (row != null) {
          row!.select(place);
        } else {
          _stops.insert(_stops.length < 2 ? _stops.length : _stops.length - 1,
              _DraftStop.fromPlace(place));
        }
      });
    } else if (row != null &&
        original != null &&
        original['latitude'] != null) {
      // Dismissing an edit preserves a previously selected place.
      final position = _stops.indexOf(row!);
      if (position >= 0)
        _edit(() => _stops[position] = _DraftStop.fromJson(original));
    }
  }

  Widget _stopTile(int index) {
    final draft = _stops[index];
    final stop = draft;
    final first = index == 0;
    final last = index == _stops.length - 1;
    final role = first
        ? 'Starting point'
        : last
            ? 'Destination'
            : 'Stopover';
    return Card(
        child: ListTile(
            leading: CircleAvatar(radius: 16, child: Text('${index + 1}')),
            title: Text(stop.name.isEmpty ? 'Choose a place' : stop.name),
            subtitle: Text(
                [
                  role,
                  if (draft.plan.isNotEmpty) stopPlanSummary(draft.plan),
                  if (stop.latitude == null || stop.longitude == null)
                    'Select coordinates',
                  if (stop.subtitle.isNotEmpty) stop.subtitle
                ].join(' · '),
                maxLines: 2,
                overflow: TextOverflow.ellipsis),
            onTap: _locked ? null : () => _chooseStop(role, index: index),
            trailing: first || last
                ? IconButton(
                    tooltip: 'Change ${role.toLowerCase()}',
                    icon: const Icon(Icons.edit_location_alt_outlined),
                    onPressed:
                        _locked ? null : () => _chooseStop(role, index: index))
                : PopupMenuButton<String>(
                    tooltip: 'Edit stop ${index + 1}',
                    enabled: !_locked,
                    onSelected: (action) async {
                      if (action == 'plan') {
                        final initial = Map<String, dynamic>.from(draft.plan);
                        final plan = await editStopPlan(context, draft.plan,
                            onDraft: (v) => _edit(() => draft.plan = v));
                        if (plan == null && mounted)
                          _edit(() => draft.plan = initial);
                        if (plan != null && mounted) {
                          _edit(() => draft.plan = plan);
                        }
                        return;
                      }
                      _edit(() {
                        final visit = _stops.removeAt(index);
                        if (action == 'earlier') {
                          _stops.insert(index - 1, visit);
                        } else if (action == 'later') {
                          _stops.insert(index + 1, visit);
                        }
                      });
                    },
                    itemBuilder: (_) => [
                          const PopupMenuItem(
                              value: 'plan', child: Text('Edit stop plan')),
                          if (index > 1)
                            const PopupMenuItem(
                                value: 'earlier', child: Text('Move earlier')),
                          if (index < _stops.length - 2)
                            const PopupMenuItem(
                                value: 'later', child: Text('Move later')),
                          const PopupMenuItem(
                              value: 'remove', child: Text('Remove stopover')),
                        ])));
  }

  Future<void> _schedule() async {
    final now = widget.now().toLocal();
    final lastDate = now.add(const Duration(days: 730));
    final suggested =
        _date != null && _date!.isAfter(now) && !_date!.isAfter(lastDate)
            ? _date!
            : now.add(const Duration(hours: 1));
    final date = await showDatePicker(
        context: context,
        initialDate: suggested,
        currentDate: now,
        firstDate: DateTime(now.year, now.month, now.day),
        lastDate: lastDate);
    if (date == null || !mounted) return;
    final chosenDay = date.toIso8601String().substring(0, 10);
    if (chosenDay != _day)
      _edit(() {
        _day = chosenDay;
        _time = '';
        _date = null;
      });
    final time = await showTimePicker(
        context: context, initialTime: TimeOfDay.fromDateTime(suggested));
    if (time != null && mounted) {
      final picked =
          DateTime(date.year, date.month, date.day, time.hour, time.minute);
      _edit(() {
        _time =
            '${time.hour.toString().padLeft(2, '0')}:${time.minute.toString().padLeft(2, '0')}';
        if (picked.day != date.day ||
            picked.hour != time.hour ||
            picked.minute != time.minute) {
          _date = null;
          _departureError =
              'That local time does not exist. Choose another departure time.';
        } else {
          _date = picked;
          _departureError = _scheduleError;
        }
      });
    }
  }

  Future<void> _save() async {
    if (_busy || !_form.currentState!.validate()) return;
    if (_stops.length < 2 ||
        _stops.any((s) =>
            s.name.trim().isEmpty ||
            s.latitude == null ||
            s.longitude == null)) {
      setState(() => _error = 'Choose a starting point and destination.');
      return;
    }
    final error = _scheduleError;
    if (error != null) {
      _showDepartureError(error);
      return;
    }
    final briefingError =
        returnTimeError(_briefing, _immediate ? widget.now() : _date!);
    if (briefingError != null) {
      setState(() => _error = briefingError);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (_base['cover_upload_pending'] == true)
        throw const FormatException(
            'Finish or remove the interrupted cover upload before publishing.');
      final info = Map<String, dynamic>.from(_briefing)
        ..removeWhere((k, v) => v == null || v == '');
      if (info.containsKey('participant_cap')) {
        final cap = int.tryParse(info['participant_cap'].toString());
        if (cap == null || cap < 1 || cap > 2147483647)
          throw const FormatException(
              'Review the rider limit in the briefing.');
        info['participant_cap'] = cap;
      }
      if (info['estimated_return_at'] != null)
        info['estimated_return_at'] =
            DateTime.parse(info['estimated_return_at'])
                .toUtc()
                .toIso8601String();
      Map<String, dynamic> planFor(_DraftStop stop) {
        final result = Map<String, dynamic>.from(stop.plan)
          ..removeWhere((k, v) => v == null || v == '');
        if (result.containsKey('dwell_minutes')) {
          final value = int.tryParse(result['dwell_minutes'].toString());
          if (value == null || value < 0 || value > 1440)
            throw const FormatException('Review the minutes in the stop plan.');
          result['dwell_minutes'] = value;
        }
        return result;
      }

      if (_drafts.draft == null) _drafts.edit(_snapshot());
      final ride = await _drafts.publish({
        if ((_base['image_url'] ?? '') != '') 'image_url': _base['image_url'],
        'title': _title.text.trim(),
        'description': _description.text.trim(),
        'privacy': _private ? 'PRIVATE' : 'PUBLIC',
        'vehicle_profile': _vehicle,
        'departure_mode': _immediate ? 'IMMEDIATE' : 'SCHEDULED',
        if (!_immediate) 'scheduled_at': _date!.toUtc().toIso8601String(),
        if (info.isNotEmpty) 'briefing': info,
        'start_location_name': _stops.first.name,
        'end_location_name': _stops.last.name,
        'waypoints': _stops
            .asMap()
            .entries
            .map((e) => {
                  'sequence_order': e.key,
                  'location_name': e.value.name,
                  'latitude': e.value.latitude,
                  'longitude': e.value.longitude,
                  if (e.value.plan.isNotEmpty) 'stop_plan': planFor(e.value),
                  'is_stopover': e.key > 0 && e.key < _stops.length - 1
                })
            .toList()
      });
      _published(ride);
    } catch (e) {
      if (!mounted) return;
      if (e is ServerException &&
          (e.field == 'scheduled_at' || e.field == 'departure_mode')) {
        _showDepartureError(e.message);
      } else {
        setState(() => _error = friendlyError(e));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _published(RideModel ride) {
    if (!mounted || !_drafts.current) return;
    ref.invalidate(ridesProvider);
    ref.invalidate(dashboardStatsProvider);
    Navigator.pushReplacement(context,
        MaterialPageRoute(builder: (_) => RideDetailsScreen(ride: ride)));
  }

  Future<void> _retryPublish() async {
    setState(() => _busy = true);
    try {
      _published(await _drafts.publish({}));
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Plan a ride')),
      body: Form(
          key: _form,
          child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(24, 12, 24, 32),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text('Good roads.\nBetter company.',
                        style: Theme.of(context).textTheme.displaySmall),
                    Semantics(liveRegion: true, child: Text(_drafts.status)),
                    if (_opening) const LinearProgressIndicator(),
                    if (!_opening && !_drafts.ready)
                      TextButton(
                          onPressed: _open,
                          child: const Text('Retry opening draft')),
                    if (_drafts.pendingPublish != null) ...[
                      FilledButton(
                          onPressed: _busy ? null : _retryPublish,
                          child: const Text('Retry previous publication')),
                      TextButton(
                          onPressed:
                              _busy ? null : () => _recover(useAccount: true),
                          child: const Text('Load account draft')),
                    ] else if (_drafts.conflict) ...[
                      TextButton(
                          onPressed: _opening
                              ? null
                              : () => _recover(useAccount: true),
                          child: const Text('Load account draft')),
                      TextButton(
                          onPressed:
                              _opening ? null : () => _recover(usePhone: true),
                          child: Text(_drafts.deleting
                              ? 'Confirm pending discard'
                              : 'Keep phone copy')),
                    ] else if (_drafts.networkError ||
                        _drafts.localError ||
                        _drafts.deleting)
                      TextButton(
                          onPressed: _opening ? null : () => _recover(),
                          child: const Text('Retry draft sync')),
                    if (_seedPending && !_locked && !_drafts.conflict)
                      TextButton(
                          onPressed: _replaceSeed,
                          child: Text(widget.clubDraft?['scheduled_at'] == null
                              ? 'Use selected route instead'
                              : 'Use this club date instead')),
                    if (_drafts.draft != null && !_locked && !_drafts.conflict)
                      TextButton(
                          onPressed: _discard,
                          child: const Text('Discard draft')),
                    if (_base['cover_upload_pending'] == true)
                      TextButton(
                          onPressed: _locked
                              ? null
                              : () => _edit(() {
                                    _base['cover_upload_pending'] = false;
                                  }),
                          child: const Text('Remove interrupted cover upload')),
                    if ((_base['image_url'] ?? '') != '')
                      Text('Cover image saved with this draft.'),
                    const SizedBox(height: 28),
                    TextFormField(
                        controller: _title,
                        onChanged: (_) => _drafts.edit(_snapshot()),
                        enabled: !_locked,
                        maxLength: 100,
                        decoration: const InputDecoration(
                            labelText: 'Ride name',
                            hintText: 'Sunday coast ride'),
                        validator: (s) => s == null || s.trim().length < 3
                            ? 'Use at least 3 characters'
                            : null),
                    const SizedBox(height: 12),
                    TextFormField(
                        controller: _description,
                        onChanged: (_) => _drafts.edit(_snapshot()),
                        enabled: !_locked,
                        maxLines: 3,
                        maxLength: 1000,
                        decoration: const InputDecoration(
                            labelText: 'A little about the ride (optional)')),
                    const SizedBox(height: 16),
                    Text('Your route',
                        style: Theme.of(context).textTheme.titleLarge),
                    const SizedBox(height: 10),
                    for (var i = 0; i < _stops.length; i++) _stopTile(i),
                    const SizedBox(height: 8),
                    OutlinedButton.icon(
                        onPressed: _locked || _stops.length >= 25
                            ? null
                            : () => _chooseStop(_nextStopLabel),
                        icon: const Icon(Icons.add_location_alt_outlined),
                        label: Text(_nextStopLabel)),
                    const SizedBox(height: 18),
                    Column(
                        key: _departureField,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text('Departure',
                              style: Theme.of(context).textTheme.titleLarge),
                          const SizedBox(height: 8),
                          SegmentedButton<bool>(
                              segments: const [
                                ButtonSegment(
                                    value: false, label: Text('Schedule')),
                                ButtonSegment(
                                    value: true, label: Text('Leave now')),
                              ],
                              selected: {
                                _immediate
                              },
                              onSelectionChanged: _locked
                                  ? null
                                  : (s) => _edit(() {
                                        _immediate = s.first;
                                        _departureError = null;
                                      })),
                          if (_immediate)
                            const Padding(
                                padding: EdgeInsets.only(top: 8),
                                child: Text(
                                    'Start the ride from ride details when your group is ready.'))
                          else
                            Card(
                                child: ListTile(
                                    leading: const Icon(Icons.schedule),
                                    title:
                                        const Text('Departure date and time'),
                                    subtitle: Text(_date == null
                                        ? (_day.isEmpty && _time.isEmpty
                                            ? 'Choose in your local time'
                                            : '$_day $_time · complete the departure')
                                        : shortDate(_date)),
                                    trailing: const Icon(Icons.chevron_right),
                                    onTap: _locked ? null : _schedule)),
                          if (_departureError != null)
                            Semantics(
                                liveRegion: true,
                                child: Text(_departureError!,
                                    style: TextStyle(
                                        color: Theme.of(context)
                                            .colorScheme
                                            .error))),
                        ]),
                    const SizedBox(height: 18),
                    DropdownButtonFormField<String>(
                        key: ValueKey(_vehicle),
                        initialValue: _vehicle,
                        isExpanded: true,
                        decoration:
                            const InputDecoration(labelText: 'Vehicle profile'),
                        items: [
                          for (final entry in {
                            'motorcycle': 'Motorcycle',
                            'cruiser': 'Cruiser / touring',
                            'adventure': 'Adventure / dual-sport',
                            'scooter': 'Scooter',
                            'car': 'Car',
                            if (![
                              'motorcycle',
                              'cruiser',
                              'adventure',
                              'scooter',
                              'car'
                            ].contains(_vehicle))
                              _vehicle: _vehicle
                          }.entries)
                            DropdownMenuItem(
                                value: entry.key,
                                child: Text(entry.value,
                                    overflow: TextOverflow.ellipsis))
                        ],
                        onChanged: _locked
                            ? null
                            : (v) {
                                if (v != null) _edit(() => _vehicle = v);
                              }),
                    const SizedBox(height: 16),
                    const Text(
                        'Vehicle records the group’s preference. Motorbike, scooter and car previews use driving routes. Check local access restrictions and road conditions.'),
                    SwitchListTile.adaptive(
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Private ride'),
                        subtitle: Text(_private
                            ? 'Only members can see the ride details. Riders can join by invitation or code.'
                            : 'Anyone can find this ride. Signed-in riders can join.'),
                        value: _private,
                        onChanged:
                            _locked ? null : (v) => _edit(() => _private = v)),
                    ExpansionTile(
                        title: const Text('Ride briefing (optional)'),
                        children: [
                          if (_briefing.isNotEmpty) BriefingSummary(_briefing),
                          OutlinedButton(
                              onPressed: _locked
                                  ? null
                                  : () async {
                                      final briefing = await Navigator.push<
                                              Map<String, dynamic>>(
                                          context,
                                          MaterialPageRoute(
                                              builder: (_) => BriefingEditor(
                                                  original:
                                                      Map<String, dynamic>.from(
                                                          _briefing),
                                                  onDraft: (v) => _edit(
                                                      () => _briefing = v),
                                                  now: widget.now,
                                                  departure: _immediate
                                                      ? widget.now()
                                                      : _date ??
                                                          widget.now())));
                                      if (mounted && briefing != null) {
                                        _edit(() => _briefing = briefing);
                                      }
                                    },
                              child: Text(_briefing.isEmpty
                                  ? 'Add ride briefing'
                                  : 'Edit ride briefing')),
                        ]),
                    if (_error != null)
                      Padding(
                          padding: const EdgeInsets.symmetric(vertical: 12),
                          child: Text(_error!,
                              style: TextStyle(
                                  color: Theme.of(context).colorScheme.error))),
                    const SizedBox(height: 20),
                    const Text(
                        'After creating the ride, open Riders and choose Invite a rider.'),
                    const SizedBox(height: 8),
                    FilledButton.icon(
                        onPressed: _locked || _drafts.conflict ? null : _save,
                        icon: _busy
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child:
                                    CircularProgressIndicator(strokeWidth: 2))
                            : const Icon(Icons.arrow_forward),
                        label: Text(
                            _busy ? 'Creating your ride…' : 'Create ride')),
                  ]))));
}
