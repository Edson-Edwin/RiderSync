import 'dart:async';
import 'package:flutter/material.dart';
import '../core/network/request_id.dart';
import '../core/storage/secure_storage.dart';
import '../services/garage_readiness_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/entity_form.dart';

class GarageMaintenanceScreen extends StatefulWidget {
  const GarageMaintenanceScreen(
      {super.key, required this.bikeId, this.title = 'Motorcycle'});
  final String bikeId, title;
  @override
  State<GarageMaintenanceScreen> createState() => _MaintenanceState();
}

class _MaintenanceState extends State<GarageMaintenanceScreen> {
  final account = SecureStorage.sessionGeneration;
  late final StreamSubscription<int> session;
  bool get current => mounted && account == SecureStorage.sessionGeneration;
  int history = 0, reminders = 0;
  late Future<Map> result;
  Future<Map> read() =>
      GarageReadinessService.maintenance(widget.bikeId, history, reminders);
  @override
  void initState() {
    super.initState();
    session = SecureStorage.sessionChanges.listen((_) {
      if (mounted) setState(() {});
    });
    result = read();
  }

  @override
  void dispose() {
    session.cancel();
    super.dispose();
  }

  String? dateError(String? s) {
    final date = DateTime.tryParse(s ?? '');
    if (date == null ||
        s != date.toIso8601String().split('T').first ||
        !RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(s!))
      return 'Enter a valid date as YYYY-MM-DD.';
    return null;
  }

  String? kmError(String? s) => RegExp(r'^\d{1,7}$').hasMatch(s ?? '')
      ? null
      : 'Enter whole kilometres from 0 to 9,999,999.';

  Future<void> edit(String kind, bool reminder, String today) async {
    final id = newRequestId(); // Reuse the operation ID if the reply is lost.
    final service = kind == 'SERVICE';
    final title = reminder
        ? (service ? 'Service reminder' : 'Document expiry reminder')
        : (service ? 'Record service' : 'Record odometer');
    final saved = await showModalBottomSheet<bool>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => StreamBuilder<int>(
            stream: SecureStorage.sessionChanges,
            builder: (ctx, change) => !current
                ? const Text('Your signed-in account changed.')
                : EntityForm(
                    title: title,
                    fields: [
                      if (reminder)
                        FormFieldSpec('label', 'Reminder name',
                            validator: (s) => s!.runes.length > 100 ||
                                    RegExp(r'[\x00-\x1F\x7F]').hasMatch(s)
                                ? 'Use up to 100 characters on one line.'
                                : null),
                      FormFieldSpec(
                          'date', reminder ? 'Due date' : 'Date recorded',
                          hint: 'YYYY-MM-DD',
                          value: reminder ? null : today,
                          optional: service && reminder,
                          validator: (s) =>
                              dateError(s) ??
                              (!reminder && s!.compareTo(today) > 0
                                  ? 'Choose today or an earlier date.'
                                  : null)),
                      if (!reminder || service)
                        FormFieldSpec('km',
                            reminder ? 'Due at odometer (km)' : 'Odometer (km)',
                            numeric: true,
                            optional: service,
                            validator: kmError),
                      if (!reminder)
                        FormFieldSpec('note', 'Service or reading note',
                            optional: !service),
                    ],
                    onSave: (fields) async {
                      if (!current)
                        throw StateError('Your signed-in account changed.');
                      final km = int.tryParse(fields['km'] ?? '');
                      if (reminder) {
                        if (fields['date'] == null && km == null)
                          throw ArgumentError(
                              'Enter a due date or odometer reading.');
                        await GarageReadinessService.remind(widget.bikeId, id,
                            kind: kind,
                            label: fields['label'],
                            date: fields['date'],
                            km: km);
                      } else {
                        await GarageReadinessService.record(widget.bikeId, id,
                            kind: kind,
                            date: fields['date'],
                            km: km,
                            note: fields['note']);
                      }
                    })));
    if (current && saved == true)
      setState(() {
        history = reminders = 0;
        result = read();
      });
  }

  Widget pages(bool forReminders, bool more) {
    final page = forReminders ? reminders : history;
    void go(int value) => setState(() {
          if (forReminders) {
            reminders = value;
          } else {
            history = value;
          }
          result = read();
        });
    if (page == 0 && !more) return const SizedBox.shrink();
    return Wrap(children: [
      TextButton(
          onPressed: page == 0 ? null : () => go(page - 1),
          child: const Text('Previous')),
      TextButton(
          onPressed: more ? () => go(page + 1) : null,
          child: const Text('Next')),
    ]);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: !current
          ? const Center(child: Text('Sign in to see your motorcycle records.'))
          : FutureBuilder<Map>(
              future: result,
              builder: (context, snap) {
                if (snap.connectionState != ConnectionState.done)
                  return const LinearProgressIndicator();
                if (snap.hasError)
                  return Center(
                      child: TextButton(
                          onPressed: () => setState(() => result = read()),
                          child: Text('${friendlyError(snap.error!)} Retry')));
                final data = snap.requireData, today = data['today'] as String;
                return ListView(padding: const EdgeInsets.all(20), children: [
                  Text('Private service history',
                      style: Theme.of(context).textTheme.titleLarge),
                  Text(data['odometer_km'] == null
                      ? 'No odometer reading recorded.'
                      : '${data['odometer_km']} km recorded on ${data['odometer_date']}'),
                  Wrap(children: [
                    TextButton(
                        onPressed: () => edit('ODOMETER', false, today),
                        child: const Text('Record odometer')),
                    TextButton(
                        onPressed: () => edit('SERVICE', false, today),
                        child: const Text('Record service')),
                  ]),
                  if ((data['history'] as List).isEmpty)
                    const Text('No entries on this page.'),
                  for (final row in data['history'])
                    ListTile(
                        title: Text(row['kind'] == 'SERVICE'
                            ? 'Service'
                            : 'Odometer reading'),
                        subtitle: Text([
                          row['recorded_on'],
                          if (row['odometer_km'] != null)
                            '${row['odometer_km']} km',
                          if (row['note'] != null) row['note']
                        ].join(' · ')),
                        trailing: IconButton(
                          tooltip: 'Remove incorrect entry',
                          icon: const Icon(Icons.delete_outline),
                          onPressed: () async {
                            if (!await confirmRemoval(context,
                                    'Remove this ${row['recorded_on']} entry?') ||
                                !current) return;
                            try {
                              await GarageReadinessService.removeRecord(
                                  widget.bikeId, row['id']);
                              if (current)
                                setState(() {
                                  history = 0;
                                  result = read();
                                });
                            } catch (e) {
                              if (current) showMessage(context, e);
                            }
                          },
                        )),
                  pages(false, data['history_has_more'] == true),
                  const Divider(),
                  Text('Your reminders',
                      style: Theme.of(context).textTheme.titleLarge),
                  Text(
                      'Dates use ${data['time_zone']}. Distance reminders use the readings you enter. Due reminders appear in your inbox.'),
                  Wrap(children: [
                    TextButton(
                        onPressed: () => edit('SERVICE', true, today),
                        child: const Text('Add service reminder')),
                    TextButton(
                        onPressed: () => edit('DOCUMENT_EXPIRY', true, today),
                        child: const Text('Add document expiry')),
                  ]),
                  if ((data['reminders'] as List).isEmpty)
                    const Text('No reminders on this page.'),
                  for (final row in data['reminders'])
                    ListTile(
                        title: Text(row['label']),
                        subtitle: Text([
                          row['status'],
                          if (row['due_on'] != null) row['due_on'],
                          if (row['due_km'] != null) '${row['due_km']} km'
                        ].join(' · ')),
                        trailing: row['status'] == 'DISMISSED'
                            ? null
                            : IconButton(
                                tooltip: 'Dismiss reminder',
                                icon: const Icon(Icons.close),
                                onPressed: () async {
                                  if (!current) return;
                                  try {
                                    await GarageReadinessService.dismiss(
                                        widget.bikeId, row['id']);
                                    if (current)
                                      setState(() => result = read());
                                  } catch (e) {
                                    if (current) showMessage(context, e);
                                  }
                                })),
                  pages(true, data['reminders_has_more'] == true),
                ]);
              }));
}
