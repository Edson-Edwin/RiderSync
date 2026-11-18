import 'package:flutter/material.dart';
import '../core/network/api_client.dart';
import '../services/geocoding_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import '../widgets/event_venue.dart';
import '../widgets/event_visibility.dart';

class CreateEventScreen extends StatefulWidget {
  const CreateEventScreen({super.key});
  @override
  State<CreateEventScreen> createState() => _CreateEventScreenState();
}

class _CreateEventScreenState extends State<CreateEventScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController(),
      _description = TextEditingController(),
      _capacity = TextEditingController();
  GeocodingResult? _place;
  DateTime? _date, _end;
  String _type = 'MEETUP';
  EventVisibility? _visibility;
  bool _busy = false;
  String? _error;
  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    _capacity.dispose();
    super.dispose();
  }

  Future<void> _schedule({bool end = false}) async {
    final now = DateTime.now();
    final selected = (end ? _end ?? _date : _date) ?? now;
    final initial = selected.isBefore(now) ? now : selected;
    final date = await showDatePicker(
        context: context,
        initialDate: initial,
        firstDate: DateTime(now.year, now.month, now.day),
        lastDate: now.add(const Duration(days: 730)));
    if (date == null || !mounted) return;
    final time = await showTimePicker(
        context: context, initialTime: TimeOfDay.fromDateTime(initial));
    if (time != null && mounted) {
      setState(() {
        final value =
            DateTime(date.year, date.month, date.day, time.hour, time.minute);
        if (end) {
          _end = value;
        } else {
          _date = value;
        }
      });
    }
  }

  Future<void> _save() async {
    if (_busy || !_form.currentState!.validate()) return;
    if (_visibility == null) {
      setState(() => _error = 'Choose who can see this event.');
      return;
    }
    if (_place == null || _date == null || _date!.isBefore(DateTime.now())) {
      setState(() => _error = 'Choose a venue and a future date.');
      return;
    }
    if (_end != null && !_end!.isAfter(_date!)) {
      setState(() => _error = 'End time must be after the start time.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final event = await ApiClient.post('/events', body: {
        'title': _title.text.trim(),
        'description': _description.text.trim(),
        'event_type': _type,
        'start_at': _date!.toUtc().toIso8601String(),
        if (_end != null) 'end_at': _end!.toUtc().toIso8601String(),
        if (_capacity.text.trim().isNotEmpty)
          'capacity': int.parse(_capacity.text.trim()),
        'location_name': _place!.title,
        'address': _place!.address,
        'city': _place!.city,
        'state': _place!.state,
        'country': _place!.country,
        'latitude': _place!.location.latitude,
        'longitude': _place!.location.longitude,
        'visibility': _visibility!.apiValue,
        'is_paid': false
      });
      if (mounted) Navigator.pop(context, event['id'] as String);
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Create an event')),
      body: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.all(24), children: [
            Text('Bring people together.',
                style: Theme.of(context).textTheme.headlineMedium),
            const SizedBox(height: 24),
            TextFormField(
                controller: _title,
                enabled: !_busy,
                maxLength: 200,
                decoration: const InputDecoration(labelText: 'Event name'),
                validator: (s) => (s?.trim().length ?? 0) < 3
                    ? 'Use at least 3 characters'
                    : null),
            const SizedBox(height: 12),
            TextFormField(
                controller: _description,
                enabled: !_busy,
                minLines: 3,
                maxLines: 6,
                maxLength: 3000,
                decoration:
                    const InputDecoration(labelText: 'What’s the plan?'),
                validator: (s) => (s?.trim().length ?? 0) < 10
                    ? 'Use at least 10 characters'
                    : null),
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
                initialValue: _type,
                decoration: const InputDecoration(labelText: 'Event type'),
                items: eventTypes
                    .map((s) => DropdownMenuItem(
                        value: s, child: Text(s.toLowerCase())))
                    .toList(),
                onChanged: _busy ? null : (s) => setState(() => _type = s!)),
            const SizedBox(height: 16),
            Card(
                child: ListTile(
                    leading: const Icon(Icons.place_outlined),
                    title: Text(_place?.title ?? 'Choose a venue'),
                    subtitle: _place == null ? null : Text(_place!.subtitle),
                    onTap: _busy
                        ? null
                        : () async {
                            final place =
                                await pickPlace(context, 'Event venue');
                            if (place != null && mounted) {
                              setState(() => _place = place);
                            }
                          })),
            const SizedBox(height: 12),
            Card(
                child: ListTile(
                    leading: const Icon(Icons.schedule),
                    title: const Text('Date and time'),
                    subtitle: Text(shortDate(_date)),
                    onTap: _busy ? null : () => _schedule())),
            const SizedBox(height: 12),
            Card(
                child: ListTile(
                    leading: const Icon(Icons.event_available_outlined),
                    title: const Text('End time (optional)'),
                    subtitle: Text(
                        _end == null ? 'No end time set' : shortDate(_end)),
                    trailing: _end == null
                        ? null
                        : IconButton(
                            tooltip: 'Clear end time',
                            onPressed: _busy
                                ? null
                                : () => setState(() => _end = null),
                            icon: const Icon(Icons.close)),
                    onTap: _busy ? null : () => _schedule(end: true))),
            const SizedBox(height: 16),
            TextFormField(
                controller: _capacity,
                enabled: !_busy,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(
                    labelText: 'Capacity (optional)',
                    helperText: 'Leave blank for unlimited places.'),
                validator: (value) {
                  if (value == null || value.trim().isEmpty) return null;
                  final capacity = int.tryParse(value.trim());
                  return capacity == null || capacity <= 0
                      ? 'Enter a positive whole number'
                      : null;
                }),
            const SizedBox(height: 24),
            EventVisibilityField(
                value: _visibility,
                requireSelection: true,
                onChanged: _busy
                    ? null
                    : (value) => setState(() => _visibility = value)),
            const SizedBox(height: 12),
            const Text('Registration is free.'),
            if (_error != null)
              Padding(
                  padding: const EdgeInsets.symmetric(vertical: 16),
                  child: Text(_error!,
                      style: TextStyle(
                          color: Theme.of(context).colorScheme.error))),
            const SizedBox(height: 20),
            FilledButton(
                onPressed: _busy ? null : _save,
                child: Text(_busy ? 'Publishing…' : 'Publish event'))
          ])));
}
