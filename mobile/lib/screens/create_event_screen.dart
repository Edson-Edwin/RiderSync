import 'package:flutter/material.dart';
import '../core/network/api_client.dart';
import '../services/geocoding_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';

class CreateEventScreen extends StatefulWidget {
  const CreateEventScreen({super.key});
  @override
  State<CreateEventScreen> createState() => _CreateEventScreenState();
}

class _CreateEventScreenState extends State<CreateEventScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController(),
      _description = TextEditingController();
  GeocodingResult? _place;
  DateTime? _date;
  String _type = 'MEETUP';
  bool _busy = false;
  String? _error;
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
        initialDate: now,
        firstDate: DateTime(now.year, now.month, now.day),
        lastDate: now.add(const Duration(days: 730)));
    if (date == null || !mounted) return;
    final time =
        await showTimePicker(context: context, initialTime: TimeOfDay.now());
    if (time != null && mounted) {
      setState(() => _date =
          DateTime(date.year, date.month, date.day, time.hour, time.minute));
    }
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    if (_place == null || _date == null || _date!.isBefore(DateTime.now())) {
      setState(() => _error = 'Choose a venue and a future date.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ApiClient.post('/events', body: {
        'title': _title.text.trim(),
        'description': _description.text.trim(),
        'event_type': _type,
        'start_at': _date!.toUtc().toIso8601String(),
        'location_name': _place!.title,
        'address': _place!.subtitle,
        'latitude': _place!.location.latitude,
        'longitude': _place!.location.longitude,
        'visibility': 'PUBLIC',
        'is_paid': false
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
      appBar: AppBar(title: const Text('Create an event')),
      body: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.all(24), children: [
            Text('Bring people together.',
                style: Theme.of(context).textTheme.headlineMedium),
            const SizedBox(height: 24),
            TextFormField(
                controller: _title,
                maxLength: 200,
                decoration: const InputDecoration(labelText: 'Event name'),
                validator: (s) => (s?.trim().length ?? 0) < 3
                    ? 'Use at least 3 characters'
                    : null),
            const SizedBox(height: 12),
            TextFormField(
                controller: _description,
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
                items: ['MEETUP', 'FESTIVAL', 'CHARITY', 'OTHERS']
                    .map((s) => DropdownMenuItem(
                        value: s, child: Text(s.toLowerCase())))
                    .toList(),
                onChanged: (s) => setState(() => _type = s!)),
            const SizedBox(height: 16),
            Card(
                child: ListTile(
                    leading: const Icon(Icons.place_outlined),
                    title: Text(_place?.title ?? 'Choose a venue'),
                    subtitle: _place == null ? null : Text(_place!.subtitle),
                    onTap: () async {
                      final place = await pickPlace(context, 'Event venue');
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
                    onTap: _schedule)),
            const SizedBox(height: 24),
            const Text('This creates a free, public event.'),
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
