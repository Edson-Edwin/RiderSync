import 'package:flutter/material.dart';
import '../core/network/api_client.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import '../widgets/event_venue.dart';
import '../widgets/event_visibility.dart';

class EditEventScreen extends StatefulWidget {
  final Map<String, dynamic> event;
  const EditEventScreen({super.key, required this.event});
  @override
  State<EditEventScreen> createState() => _EditEventScreenState();
}

class _EditEventScreenState extends State<EditEventScreen> {
  final _form = GlobalKey<FormState>();
  late final _title =
      TextEditingController(text: widget.event['title']?.toString());
  late final _description =
      TextEditingController(text: widget.event['description']?.toString());
  final _venueName = TextEditingController();
  final _streetAddress = TextEditingController();
  Map<String, dynamic>? _newVenue;
  late String? _type = widget.event['event_type'] as String?;

  late final _originalVisibility =
      EventVisibility.fromApi(widget.event['visibility']);
  late EventVisibility? _visibility = _originalVisibility;

  Future<void> _chooseVenue() async {
    final place = await pickPlace(context, 'Event venue');
    if (place == null || !mounted) return;
    setState(() {
      _venueName.text = place.title;
      _streetAddress.text = place.address;
      _newVenue = {
        'location_name': place.title,
        'address': place.address,
        'city': place.city,
        'state': place.state,
        'country': place.country,
        'latitude': place.location.latitude,
        'longitude': place.location.longitude,
      };
    });
  }

  late final _capacity =
      TextEditingController(text: widget.event['capacity']?.toString());
  late DateTime? _start =
      DateTime.tryParse(widget.event['start_at']?.toString() ?? '')?.toLocal();
  late DateTime? _end =
      DateTime.tryParse(widget.event['end_at']?.toString() ?? '')?.toLocal();
  bool _busy = false;
  String? _error;
  @override
  void dispose() {
    for (final c in [
      _title,
      _description,
      _capacity,
      _venueName,
      _streetAddress
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _schedule(bool end) async {
    final now = DateTime.now();
    final selected = (end ? _end ?? _start : _start) ?? now;
    final initial = selected.isBefore(now) ? now : selected;
    final latest = now.add(const Duration(days: 3650));
    final date = await showDatePicker(
        context: context,
        initialDate: initial.isAfter(latest) ? latest : initial,
        firstDate: DateTime(now.year, now.month, now.day),
        lastDate: latest);
    if (date == null || !mounted) return;
    final time = await showTimePicker(
        context: context, initialTime: TimeOfDay.fromDateTime(initial));
    if (time == null || !mounted) return;
    setState(() {
      final value =
          DateTime(date.year, date.month, date.day, time.hour, time.minute);
      if (end) {
        _end = value;
      } else {
        _start = value;
      }
    });
  }

  Future<void> _save() async {
    if (_busy || !_form.currentState!.validate()) return;
    if (_start == null || (_end != null && !_end!.isAfter(_start!))) {
      setState(() => _error = 'Choose a start time and an end time after it.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final visibilityChanged =
          _visibility != null && _visibility != _originalVisibility;
      final makePublic =
          visibilityChanged && _visibility == EventVisibility.public;
      if (makePublic) {
        final confirmed = await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
              title: const Text('Make this event public?'),
              content: const Text(
                  'Anyone will be able to find this event in discovery and see its venue.'),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('Go back')),
                FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    child: const Text('Make public')),
              ]),
        );
        if (confirmed != true || !mounted) return;
      }
      await ApiClient.patch(
          '/events/${Uri.encodeComponent(widget.event['id'].toString())}',
          body: {
            'title': _title.text.trim(),
            'description': _description.text.trim(),
            if (_type != widget.event['event_type']) 'event_type': _type,
            if (visibilityChanged) 'visibility': _visibility!.apiValue,
            if (makePublic) 'confirm_publication': true,
            ...?_newVenue,
            'start_at': _start!.toUtc().toIso8601String(),
            'end_at': _end?.toUtc().toIso8601String(),
            if (_capacity.text.trim().isNotEmpty)
              'capacity': int.parse(_capacity.text.trim()),
          });
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Edit event')),
      body: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.all(24), children: [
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
                decoration: const InputDecoration(labelText: 'Description'),
                validator: (s) => s?.trim().isNotEmpty == true
                    ? null
                    : 'Describe your event'),
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
                initialValue: eventTypes.contains(_type) ? _type : null,
                decoration: const InputDecoration(labelText: 'Event type'),
                items: eventTypes
                    .map((type) => DropdownMenuItem(
                        value: type, child: Text(type.toLowerCase())))
                    .toList(),
                onChanged:
                    _busy ? null : (type) => setState(() => _type = type)),
            const SizedBox(height: 16),
            EventVisibilityField(
                value: _visibility,
                onChanged: _busy
                    ? null
                    : (value) => setState(() => _visibility = value)),
            const SizedBox(height: 16),
            EventVenue(venue: _newVenue ?? widget.event['location'] ?? {}),
            OutlinedButton.icon(
                icon: const Icon(Icons.edit_location_alt),
                onPressed: _busy ? null : _chooseVenue,
                label: const Text('Change venue')),
            if (_newVenue != null) ...[
              TextFormField(
                controller: _venueName,
                enabled: !_busy,
                decoration: const InputDecoration(labelText: 'Venue name'),
                validator: (value) => value == null || value.trim().isEmpty
                    ? 'Enter the venue name'
                    : null,
                onChanged: (value) =>
                    setState(() => _newVenue!['location_name'] = value.trim()),
              ),
              TextFormField(
                controller: _streetAddress,
                enabled: !_busy,
                decoration: const InputDecoration(labelText: 'Street address'),
                onChanged: (value) =>
                    setState(() => _newVenue!['address'] = value.trim()),
              ),
            ],
            if (_newVenue != null && widget.event['status'] == 'PUBLISHED')
              const Text(
                  'Check the new pin before saving. Attendees will see a venue change notice.'),
            const SizedBox(height: 16),
            Card(
                child: ListTile(
                    title: const Text('Start time'),
                    subtitle: Text(shortDate(_start)),
                    leading: const Icon(Icons.schedule),
                    onTap: _busy ? null : () => _schedule(false))),
            Card(
                child: ListTile(
                    title: const Text('End time (optional)'),
                    subtitle: Text(
                        _end == null ? 'No end time set' : shortDate(_end)),
                    leading: const Icon(Icons.event_available_outlined),
                    onTap: _busy ? null : () => _schedule(true),
                    trailing: _end == null
                        ? null
                        : IconButton(
                            tooltip: 'Clear end time',
                            onPressed: _busy
                                ? null
                                : () => setState(() => _end = null),
                            icon: const Icon(Icons.close)))),
            const SizedBox(height: 16),
            TextFormField(
                controller: _capacity,
                enabled: !_busy,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(
                    labelText: 'Capacity',
                    helperText: 'Leave empty to keep the current capacity.',
                    helperMaxLines: 2),
                validator: (s) {
                  final value = s?.trim() ?? '';
                  if (value.isEmpty) return null;
                  final capacity = int.tryParse(value);
                  return capacity == null || capacity <= 0
                      ? 'Enter a positive whole number'
                      : null;
                }),
            const SizedBox(height: 24),
            if (_error != null)
              Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: Text(_error!,
                      style: TextStyle(
                          color: Theme.of(context).colorScheme.error))),
            FilledButton(
                onPressed: _busy ? null : _save,
                child: Text(_busy ? 'Saving…' : 'Save changes')),
          ])));
}
