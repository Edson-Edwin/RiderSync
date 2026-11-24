import 'dart:convert';
import 'dart:math';
import 'package:flutter/material.dart';
import '../core/network/api_client.dart';
import '../core/storage/secure_storage.dart';
import '../services/geocoding_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import '../widgets/event_venue.dart';
import '../widgets/event_form_fields.dart';
import '../widgets/event_visibility.dart';
import '../widgets/event_schedule.dart';
import '../core/errors/exceptions.dart';
import '../widgets/event_capacity_field.dart';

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
  final _schedule = EventSchedule();
  final _scheduleKey = GlobalKey<EventScheduleFieldsState>();
  String _type = 'MEETUP';
  EventVisibility? _visibility;
  late final String _publicationKey = _newPublicationKey();
  // A retry replays the original body, even after the event has started.
  Map<String, dynamic>? _pendingPublication;
  bool _busy = false, _checkingVenueTime = false;
  final _account = SecureStorage.sessionGeneration;
  bool get _current => mounted && _account == SecureStorage.sessionGeneration;
  String? _error;
  ServerException? _fieldError;

  bool get _editable => !_busy && _pendingPublication == null;

  static String _newPublicationKey() {
    final random = Random.secure();
    return base64UrlEncode(List.generate(24, (_) => random.nextInt(256)));
  }

  void _changed(String field) {
    if (_fieldError?.field == field) setState(() => _fieldError = null);
  }

  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    _capacity.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_busy || _checkingVenueTime || !_current) return;
    if (_pendingPublication == null) {
      if (!validateEventForm(_form.currentState!)) return;
      if (_visibility == null) {
        setState(() => _error = 'Choose who can see this event.');
        return;
      }
      if (!_scheduleKey.currentState!.validate()) return;
      _pendingPublication = {
        'title': trimEventText(_title.text),
        'description': trimEventText(_description.text),
        'event_type': _type,
        ..._schedule.payload,
        if (_capacity.text.trim().isNotEmpty)
          'capacity': int.parse(_capacity.text.trim()),
        'location_name': trimEventText(_place!.title),
        'address': _place!.address,
        'city': _place!.city,
        'state': _place!.state,
        'country': _place!.country,
        'latitude': _place!.location.latitude,
        'longitude': _place!.location.longitude,
        'visibility': _visibility!.apiValue,
        'is_paid': false
      };
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final event = await ApiClient.post('/events',
          body: _pendingPublication,
          headers: {'Idempotency-Key': _publicationKey});
      if (_current) Navigator.pop(context, event['id'] as String);
    } catch (e) {
      if (!_current) return;
      final status = e is ServerException ? e.statusCode : null;
      final rejected = e is UnauthorizedException ||
          (status != null && status >= 400 && status < 500 && status != 408);
      if (!rejected) {
        setState(() => _error =
            'Publication could not be confirmed. Retry to open your event, then you can edit its details.');
        return;
      }
      _pendingPublication = null;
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
      appBar: AppBar(title: const Text('Create an event')),
      body: Form(
          key: _form,
          child: EventFormBody(children: [
            Text('Bring people together.',
                style: Theme.of(context).textTheme.headlineMedium),
            const SizedBox(height: 24),
            EventTextFields(
                title: _title,
                description: _description,
                descriptionLabel: 'What’s the plan?',
                enabled: _editable,
                serverError: _fieldError,
                onChanged: _changed),
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
                initialValue: _type,
                decoration: const InputDecoration(labelText: 'Event type'),
                items: eventTypes
                    .map((s) => DropdownMenuItem(
                        value: s, child: Text(s.toLowerCase())))
                    .toList(),
                onChanged:
                    !_editable ? null : (s) => setState(() => _type = s!)),
            const SizedBox(height: 16),
            EventVenueField(
                key: ObjectKey(_place),
                name: _place?.title,
                latitude: _place?.location.latitude,
                longitude: _place?.location.longitude,
                serverError: _fieldError,
                child: Card(
                    child: ListTile(
                        leading: const Icon(Icons.place_outlined),
                        title: Text(_place?.title ?? 'Choose a venue'),
                        subtitle:
                            _place == null ? null : Text(_place!.subtitle),
                        onTap: !_editable
                            ? null
                            : () async {
                                final place =
                                    await pickPlace(context, 'Event venue');
                                if (place != null && mounted) {
                                  setState(() {
                                    _place = place;
                                    if (EventVenueField.fields
                                        .contains(_fieldError?.field)) {
                                      _fieldError = null;
                                    }
                                  });
                                }
                              }))),
            const SizedBox(height: 12),
            EventScheduleFields(
                key: _scheduleKey,
                schedule: _schedule,
                enabled: _editable,
                onResolving: (checking) =>
                    setState(() => _checkingVenueTime = checking)),
            const SizedBox(height: 16),
            EventCapacityField(
                controller: _capacity,
                enabled: _editable,
                serverError: _fieldError?.field == 'capacity'
                    ? _fieldError?.message
                    : null,
                onChanged: () => _changed('capacity')),
            const SizedBox(height: 24),
            EventVisibilityField(
                value: _visibility,
                requireSelection: true,
                onChanged: !_editable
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
                onPressed:
                    _busy || _checkingVenueTime || !_current ? null : _save,
                child: Text(_busy
                    ? 'Publishing…'
                    : _pendingPublication != null
                        ? 'Retry publication'
                        : 'Publish event'))
          ])));
}
