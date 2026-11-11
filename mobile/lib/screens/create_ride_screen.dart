import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../services/api_service.dart';
import '../services/geocoding_service.dart';
import '../providers/app_providers.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import 'ride_details_screen.dart';

class CreateRideScreen extends ConsumerStatefulWidget {
  final GeocodingResult? start, destination;
  const CreateRideScreen({super.key, this.start, this.destination});
  @override
  ConsumerState<CreateRideScreen> createState() => _CreateRideScreenState();
}

class _CreateRideScreenState extends ConsumerState<CreateRideScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController(),
      _description = TextEditingController();
  final List<GeocodingResult> _stops = [];
  DateTime? _date;
  bool _private = false, _busy = false;
  String _vehicle = 'motorcycle';
  String? _error;
  @override
  void initState() {
    super.initState();
    if (widget.start != null) _stops.add(widget.start!);
    if (widget.destination != null) _stops.add(widget.destination!);
  }

  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _schedule() async {
    final now = DateTime.now();
    final date = await showDatePicker(
        context: context,
        initialDate: _date ?? now,
        firstDate: DateTime(now.year, now.month, now.day),
        lastDate: now.add(const Duration(days: 730)));
    if (date == null || !mounted) return;
    final time = await showTimePicker(
        context: context,
        initialTime:
            TimeOfDay.fromDateTime(_date ?? now.add(const Duration(hours: 1))));
    if (time != null && mounted) {
      setState(() => _date =
          DateTime(date.year, date.month, date.day, time.hour, time.minute));
    }
  }

  Future<void> _save() async {
    if (_busy || !_form.currentState!.validate()) return;
    if (_stops.length < 2) {
      setState(() => _error = 'Choose a starting point and destination.');
      return;
    }
    if (_date == null || _date!.isBefore(DateTime.now())) {
      setState(() => _error = 'Choose a departure time in the future.');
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
        'scheduled_at': _date!.toUtc().toIso8601String(),
        'start_location_name': _stops.first.title,
        'end_location_name': _stops.last.title,
        'waypoints': _stops
            .asMap()
            .entries
            .map((e) => {
                  'sequence_order': e.key,
                  'location_name': e.value.title,
                  'latitude': e.value.location.latitude,
                  'longitude': e.value.location.longitude,
                  'is_stopover': e.key > 0 && e.key < _stops.length - 1
                })
            .toList()
      });
      ref.invalidate(ridesProvider);
      ref.invalidate(dashboardStatsProvider);
      if (mounted) {
        Navigator.pushReplacement(context,
            MaterialPageRoute(builder: (_) => RideDetailsScreen(ride: ride)));
      }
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
          child: ListView(
              padding: const EdgeInsets.fromLTRB(24, 12, 24, 32),
              children: [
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
                        labelText: 'Ride name', hintText: 'Sunday coast ride'),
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
                ..._stops.asMap().entries.map((e) => Card(
                    child: ListTile(
                        leading: CircleAvatar(
                            radius: 16, child: Text('${e.key + 1}')),
                        title: Text(e.value.title),
                        subtitle: Text(e.value.subtitle,
                            maxLines: 1, overflow: TextOverflow.ellipsis),
                        trailing: IconButton(
                            tooltip: 'Remove stop',
                            icon: const Icon(Icons.close),
                            onPressed: _busy
                                ? null
                                : () =>
                                    setState(() => _stops.removeAt(e.key)))))),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                    onPressed: _busy || _stops.length >= 25
                        ? null
                        : () async {
                            final place = await pickPlace(
                                context,
                                _stops.isEmpty
                                    ? 'Starting point'
                                    : 'Add a stop');
                            if (place != null && mounted) {
                              setState(() => _stops.add(place));
                            }
                          },
                    icon: const Icon(Icons.add_location_alt_outlined),
                    label: Text(_stops.isEmpty
                        ? 'Choose starting point'
                        : 'Add destination or stop')),
                const SizedBox(height: 18),
                Card(
                    child: ListTile(
                        leading: const Icon(Icons.schedule),
                        title: const Text('Departure'),
                        subtitle: Text(shortDate(_date)),
                        trailing: const Icon(Icons.chevron_right),
                        onTap: _busy ? null : _schedule)),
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
                    subtitle: const Text(
                        'Only riders with your invitation code can join.'),
                    value: _private,
                    onChanged:
                        _busy ? null : (v) => setState(() => _private = v)),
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
                            child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.arrow_forward),
                    label: Text(_busy ? 'Creating your ride…' : 'Create ride')),
              ])));
}
