import 'package:flutter/material.dart';
import '../core/network/api_client.dart';
import '../core/storage/secure_storage.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import '../widgets/event_venue.dart';
import '../widgets/event_form_fields.dart';
import '../widgets/event_visibility.dart';
import '../widgets/event_schedule.dart';
import '../core/errors/exceptions.dart';
import '../widgets/event_capacity_field.dart';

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
      if (EventVenueField.fields.contains(_fieldError?.field)) {
        _fieldError = null;
      }
      _venueName.text = trimEventText(place.title);
      _streetAddress.text = place.address;
      _newVenue = {
        'location_name': _venueName.text,
        'address': place.address,
        'city': place.city,
        'state': place.state,
        'country': place.country,
        'latitude': place.location.latitude,
        'longitude': place.location.longitude,
      };
    });
  }

  Map get _venue => _newVenue ?? widget.event['location'] ?? const {};
  late final _capacity =
      TextEditingController(text: widget.event['capacity']?.toString());
  late final _schedule = EventSchedule(widget.event);
  final _scheduleKey = GlobalKey<EventScheduleFieldsState>();
  bool _busy = false, _checkingVenueTime = false;
  final _account = SecureStorage.sessionGeneration;
  bool get _current => mounted && _account == SecureStorage.sessionGeneration;
  String? _error;
  ServerException? _fieldError;
  void _changed(String field) {
    if (_fieldError?.field == field) setState(() => _fieldError = null);
  }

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

  Future<void> _save() async {
    if (_busy ||
        _checkingVenueTime ||
        !_current ||
        !validateEventForm(_form.currentState!)) return;
    if (!_scheduleKey.currentState!.validate()) return;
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
        if (confirmed != true || !_current) return;
      }
      final capacity = int.tryParse(_capacity.text.trim(), radix: 10);
      await ApiClient.patch(
          '/events/${Uri.encodeComponent(widget.event['id'].toString())}',
          body: {
            'title': trimEventText(_title.text),
            'description': trimEventText(_description.text),
            if (_type != widget.event['event_type']) 'event_type': _type,
            if (visibilityChanged) 'visibility': _visibility!.apiValue,
            if (makePublic) 'confirm_publication': true,
            ...?_newVenue,
            ..._schedule.payload,
            if (capacity != widget.event['capacity']) 'capacity': capacity,
          });
      if (_current) Navigator.pop(context, true);
    } catch (e) {
      if (!_current) return;
      if (e is ServerException &&
          {'title', 'description', 'capacity', ...EventVenueField.fields}
              .contains(e.field)) {
        setState(() => _fieldError = e);
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) validateEventForm(_form.currentState!);
        });
      } else if (!_scheduleKey.currentState!.showApiError(e)) {
        setState(() => _error = friendlyError(e));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Edit event')),
      body: Form(
          key: _form,
          child: EventFormBody(children: [
            EventTextFields(
                title: _title,
                description: _description,
                descriptionLabel: 'Description',
                enabled: !_busy,
                serverError: _fieldError,
                onChanged: _changed),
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
            EventVenueField(
              key: ObjectKey(_venue),
              name: _venue['location_name'],
              latitude: _venue['latitude'],
              longitude: _venue['longitude'],
              nameHasInput: _newVenue != null,
              serverError: _fieldError,
              child: EventVenue(venue: _venue),
            ),
            OutlinedButton.icon(
                icon: const Icon(Icons.edit_location_alt),
                onPressed: _busy ? null : _chooseVenue,
                label: const Text('Change venue')),
            if (_newVenue != null) ...[
              TextFormField(
                controller: _venueName,
                enabled: !_busy,
                decoration: const InputDecoration(labelText: 'Venue name'),
                validator: (value) => eventTextError('location_name', value),
                forceErrorText: _fieldError?.field == 'location_name'
                    ? _fieldError?.message
                    : null,
                onChanged: (value) => setState(() {
                  if (_fieldError?.field == 'location_name') _fieldError = null;
                  _newVenue!['location_name'] = trimEventText(value);
                }),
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
            EventScheduleFields(
                key: _scheduleKey,
                schedule: _schedule,
                enabled: !_busy,
                onResolving: (checking) =>
                    setState(() => _checkingVenueTime = checking)),
            const SizedBox(height: 16),
            EventCapacityField(
                controller: _capacity,
                enabled: !_busy,
                editing: true,
                serverError: _fieldError?.field == 'capacity'
                    ? _fieldError?.message
                    : null,
                onChanged: () => _changed('capacity')),
            const SizedBox(height: 24),
            if (_error != null)
              Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: Text(_error!,
                      style: TextStyle(
                          color: Theme.of(context).colorScheme.error))),
            FilledButton(
                onPressed:
                    _busy || _checkingVenueTime || !_current ? null : _save,
                child: Text(_busy ? 'Saving…' : 'Save changes')),
          ])));
}
