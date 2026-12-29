import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/errors/exceptions.dart';
import '../services/api_service.dart';
import '../services/ride_publication_service.dart';
import '../models/ride_model.dart';
import '../services/geocoding_service.dart';
import '../providers/app_providers.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import 'ride_details_screen.dart';
import '../widgets/ride_briefing_fields.dart';
import '../models/ride_briefing.dart';

class _DraftStop {
  GeocodingResult place;
  Map<String, dynamic> plan = {};
  _DraftStop(this.place);
}

class CreateRideScreen extends ConsumerStatefulWidget {
  final GeocodingResult? start, destination;
  final DateTime Function() now;
  const CreateRideScreen(
      {super.key, this.start, this.destination, this.now = DateTime.now});
  @override
  ConsumerState<CreateRideScreen> createState() => _CreateRideScreenState();
}

class _CreateRideScreenState extends ConsumerState<CreateRideScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController(),
      _description = TextEditingController();
  final List<_DraftStop> _stops = [];
  Map<String, dynamic> _briefing = {};
  DateTime? _date;
  bool _private = false, _busy = false, _immediate = false;
  final _departureField = GlobalKey();
  String _vehicle = 'motorcycle';
  String? _error, _departureError, _pendingKey;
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

  @override
  void initState() {
    super.initState();
    _refreshPending();
    if (widget.start != null) _stops.add(_DraftStop(widget.start!));
    if (widget.destination != null) _stops.add(_DraftStop(widget.destination!));
  }

  @override
  void dispose() {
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
    final place = await pickPlace(context, label);
    if (place == null || !mounted) return;
    setState(() {
      if (index != null) {
        _stops[index].place = place;
      } else if (_stops.length < 2) {
        _stops.add(_DraftStop(place));
      } else {
        _stops.insert(_stops.length - 1, _DraftStop(place));
      }
    });
  }

  Widget _stopTile(int index) {
    final draft = _stops[index];
    final stop = draft.place;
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
            title: Text(stop.title),
            subtitle: Text(
                [
                  role,
                  if (draft.plan.isNotEmpty) stopPlanSummary(draft.plan),
                  if (stop.subtitle.isNotEmpty) stop.subtitle
                ].join(' · '),
                maxLines: 2,
                overflow: TextOverflow.ellipsis),
            onTap: _busy ? null : () => _chooseStop(role, index: index),
            trailing: first || last
                ? IconButton(
                    tooltip: 'Change ${role.toLowerCase()}',
                    icon: const Icon(Icons.edit_location_alt_outlined),
                    onPressed:
                        _busy ? null : () => _chooseStop(role, index: index))
                : PopupMenuButton<String>(
                    tooltip: 'Edit stop ${index + 1}',
                    enabled: !_busy,
                    onSelected: (action) async {
                      if (action == 'plan') {
                        final plan = await editStopPlan(context, draft.plan);
                        if (plan != null && mounted) {
                          setState(() => draft.plan = plan);
                        }
                        return;
                      }
                      setState(() {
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
    final time = await showTimePicker(
        context: context, initialTime: TimeOfDay.fromDateTime(suggested));
    if (time != null && mounted) {
      final picked =
          DateTime(date.year, date.month, date.day, time.hour, time.minute);
      setState(() {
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

  Future<void> _refreshPending() async {
    try {
      final key = await RidePublicationService.pendingKey();
      if (mounted && key != _pendingKey) setState(() => _pendingKey = key);
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    }
  }

  void _published(RideModel ride) {
    if (!mounted) return;
    ref.invalidate(ridesProvider);
    ref.invalidate(dashboardStatsProvider);
    Navigator.pushReplacement(context,
        MaterialPageRoute(builder: (_) => RideDetailsScreen(ride: ride)));
  }

  Future<void> _recover(String key, {bool dismiss = false}) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (dismiss) {
        await RidePublicationService.dismiss(key);
      } else {
        _published(await RidePublicationService.publish(null, retryKey: key));
      }
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) {
        await _refreshPending();
        if (mounted) setState(() => _busy = false);
      }
    }
  }

  Future<void> _save() async {
    if (_busy || !_form.currentState!.validate()) return;
    if (_stops.length < 2) {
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
      final ride = await ApiService.createRide({
        'title': _title.text.trim(),
        'description': _description.text.trim(),
        'privacy': _private ? 'PRIVATE' : 'PUBLIC',
        'vehicle_profile': _vehicle,
        'departure_mode': _immediate ? 'IMMEDIATE' : 'SCHEDULED',
        if (!_immediate) 'scheduled_at': _date!.toUtc().toIso8601String(),
        if (_briefing.isNotEmpty) 'briefing': _briefing,
        'start_location_name': _stops.first.place.title,
        'end_location_name': _stops.last.place.title,
        'waypoints': _stops
            .asMap()
            .entries
            .map((e) => {
                  'sequence_order': e.key,
                  'location_name': e.value.place.title,
                  'latitude': e.value.place.location.latitude,
                  'longitude': e.value.place.location.longitude,
                  if (e.value.plan.isNotEmpty) 'stop_plan': e.value.plan,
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
      if (mounted) {
        await _refreshPending();
        if (mounted) setState(() => _busy = false);
      }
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
                    if (_pendingKey != null) ...[
                      const Text(
                          'The previous ride may already be published. Retry to open it, or check your rides before starting another.'),
                      OutlinedButton(
                          onPressed:
                              _busy ? null : () => _recover(_pendingKey!),
                          child: const Text('Retry previous publication')),
                      TextButton(
                          onPressed: _busy
                              ? null
                              : () => _recover(_pendingKey!, dismiss: true),
                          child: const Text('Dismiss previous publication')),
                    ],
                    Text('Good roads.\nBetter company.',
                        style: Theme.of(context).textTheme.displaySmall),
                    const SizedBox(height: 10),
                    const Text('Set the plan. Bring your people.'),
                    const SizedBox(height: 28),
                    TextFormField(
                        controller: _title,
                        enabled: !_busy,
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
                        enabled: !_busy,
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
                        onPressed: _busy || _stops.length >= 25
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
                              onSelectionChanged: _busy
                                  ? null
                                  : (s) => setState(() {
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
                                        ? 'Choose in your local time'
                                        : shortDate(_date)),
                                    trailing: const Icon(Icons.chevron_right),
                                    onTap: _busy ? null : _schedule)),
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
                    SegmentedButton<String>(
                        segments: const [
                          ButtonSegment(
                              value: 'motorcycle',
                              label: Text('Motorcycle'),
                              icon: Icon(Icons.two_wheeler)),
                          ButtonSegment(
                              value: 'car',
                              label: Text('Car'),
                              icon: Icon(Icons.directions_car_outlined))
                        ],
                        selected: {
                          _vehicle
                        },
                        onSelectionChanged: _busy
                            ? null
                            : (s) => setState(() => _vehicle = s.first)),
                    const SizedBox(height: 16),
                    SwitchListTile.adaptive(
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Private ride'),
                        subtitle: Text(_private
                            ? 'Only members can see the ride details. Riders can join by invitation or code.'
                            : 'Anyone can find this ride. Signed-in riders can join.'),
                        value: _private,
                        onChanged:
                            _busy ? null : (v) => setState(() => _private = v)),
                    ExpansionTile(
                        title: const Text('Ride briefing (optional)'),
                        children: [
                          if (_briefing.isNotEmpty) BriefingSummary(_briefing),
                          OutlinedButton(
                              onPressed: _busy
                                  ? null
                                  : () async {
                                      final briefing = await Navigator.push<
                                              Map<String, dynamic>>(
                                          context,
                                          MaterialPageRoute(
                                              builder: (_) => BriefingEditor(
                                                  original: _briefing,
                                                  now: widget.now,
                                                  departure: _immediate
                                                      ? widget.now()
                                                      : _date ??
                                                          widget.now())));
                                      if (mounted && briefing != null) {
                                        setState(() => _briefing = briefing);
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
                    FilledButton.icon(
                        onPressed: _busy ? null : _save,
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
