import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import '../models/emergency_contact_model.dart';
import '../models/contact_phone.dart';
import '../core/errors/exceptions.dart';
import '../core/network/api_client.dart';
import '../services/api_service.dart';
import '../services/location_service.dart';
import '../services/manual_sos_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/entity_form.dart';
import '../theme/app_theme.dart';
import 'manual_sos_screen.dart';

class EmergencySosScreen extends StatefulWidget {
  const EmergencySosScreen({super.key});
  @override
  State<EmergencySosScreen> createState() => _EmergencySosScreenState();
}

class _EmergencySosScreenState extends State<EmergencySosScreen> {
  late Future<List<EmergencyContactModel>> _future =
      ApiService.listEmergencyContacts();
  bool _locating = false;
  void _reload() => setState(() {
        _future = ApiService.listEmergencyContacts();
      });
  Future<void> _edit([EmergencyContactModel? contact]) async {
    final existingNumbers = <String>{};
    try {
      final contacts = await _future;
      existingNumbers.addAll(contacts
          .where((c) => c.id != contact?.id)
          .map((c) => normalizedPhone(c.phoneNumber))
          .whereType<String>());
    } catch (_) {
      // The API still enforces uniqueness if loading the contact list failed.
    }
    if (!mounted) return;
    final saved = await showModalBottomSheet<bool>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => EntityForm(
            title:
                contact == null ? 'Someone you trust' : 'Edit safety contact',
            fields: [
              FormFieldSpec('name', 'Name', value: contact?.name),
              FormFieldSpec('relationship', 'Relationship',
                  value: contact?.relationship),
              FormFieldSpec('phone_number', 'Phone number',
                  value: contact?.phoneNumber,
                  hint: phoneHint, validator: (input) {
                final canonical = normalizedPhone(input);
                if (canonical == null) return invalidPhone;
                return existingNumbers.contains(canonical)
                    ? duplicatePhone
                    : null;
              })
            ],
            onSave: (data) async {
              final canonical = normalizedPhone(data['phone_number'])!;
              data['phone_number'] = canonical;
              try {
                if (contact == null) {
                  await ApiService.createEmergencyContact(data);
                } else {
                  await ApiClient.request('PUT',
                      '/users/me/emergency-contacts/${Uri.encodeComponent(contact.id)}',
                      body: data);
                }
              } on ServerException catch (error) {
                if (error.statusCode != 409) rethrow;
                existingNumbers.add(canonical);
                throw ServerException(duplicatePhone, 409);
              }
            }));
    if (saved == true && mounted) _reload();
  }

  Future<void> _copyLocation() async {
    setState(() => _locating = true);
    try {
      final point = await LocationService.current();
      final fix = SosFix(
          point.latitude, point.longitude, point.accuracy, point.timestamp);
      final now = DateTime.now();
      if (!fix.usable(now)) {
        throw const FormatException(
            'A recent GPS reading with known accuracy is unavailable. You can still call or send a message.');
      }
      await Clipboard.setData(ClipboardData(
          text:
              'My location: https://maps.google.com/?q=${fix.latitude.toStringAsFixed(5)},${fix.longitude.toStringAsFixed(5)} '
              '(±${fix.accuracy.ceil()} m, measured ${fix.measured.toUtc().toIso8601String()}, ${now.difference(fix.measured).inSeconds}s before copying).'));
      if (mounted) {
        showMessage(context,
            'Location link copied. Paste it into a message to your contact.');
      }
    } catch (e) {
      if (mounted) showMessage(context, e);
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  Widget _dialButton(EmergencyContactModel contact) {
    final phone = normalizedPhone(contact.phoneNumber);
    return FilledButton.icon(
      onPressed: phone == null
          ? null
          : () async {
              try {
                if (!await launchUrl(Uri(scheme: 'tel', path: phone))) {
                  throw Exception(
                      'No dialer is available. Call $phone from your phone.');
                }
              } catch (error) {
                if (mounted) showMessage(context, error);
              }
            },
      icon: const Icon(Icons.call_outlined),
      label: Text(phone == null ? 'Edit number to call' : 'Open phone dialer'),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Safety contacts')),
      body: ListView(padding: const EdgeInsets.all(24), children: [
        const Icon(Icons.health_and_safety_outlined,
            size: 52, color: AppTheme.primaryTeal),
        const SizedBox(height: 18),
        Text('Keep your people close.',
            style: Theme.of(context).textTheme.headlineMedium),
        const SizedBox(height: 12),
        const Text(
            'Call someone you trust or copy your location to send to them. This screen does not automatically alert contacts or emergency services. Only the number format is checked. Confirm the number with your contact and ask before listing them.',
            style: TextStyle(color: AppTheme.muted)),
        const SizedBox(height: 22),
        FilledButton.icon(
            onPressed: () => Navigator.push(context,
                MaterialPageRoute(builder: (_) => const ManualSosScreen())),
            icon: const Icon(Icons.sos),
            label: const Text('Manual help request')),
        OutlinedButton.icon(
            onPressed: _locating ? null : _copyLocation,
            icon: const Icon(Icons.my_location),
            label: Text(_locating ? 'Finding location…' : 'Copy my location')),
        const SizedBox(height: 24),
        Row(children: [
          Expanded(
              child: Text('Your contacts',
                  style: Theme.of(context).textTheme.titleLarge)),
          IconButton(
              tooltip: 'Add safety contact',
              onPressed: _edit,
              icon: const Icon(Icons.add))
        ]),
        const SizedBox(height: 12),
        FutureBuilder<List<EmergencyContactModel>>(
            future: _future,
            builder: (context, snap) {
              if (snap.connectionState != ConnectionState.done) {
                return const LoadingPanel();
              }
              if (snap.hasError) {
                return StatePanel(
                    title: 'Couldn’t load contacts',
                    message: friendlyError(snap.error!),
                    onAction: _reload);
              }
              final contacts = snap.data ?? [];
              if (contacts.isEmpty) {
                return StatePanel(
                    icon: Icons.contact_phone_outlined,
                    title: 'Add your first contact',
                    message:
                        'Save a friend or family member before your next ride.',
                    actionLabel: 'Add contact',
                    onAction: _edit);
              }
              return Column(children: [
                for (final c in contacts)
                  Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Card(
                          child: Padding(
                              padding: const EdgeInsets.all(16),
                              child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(children: [
                                      Expanded(
                                          child: Text(c.name,
                                              style: Theme.of(context)
                                                  .textTheme
                                                  .titleMedium)),
                                      IconButton(
                                          tooltip: 'Edit contact',
                                          onPressed: () => _edit(c),
                                          icon:
                                              const Icon(Icons.edit_outlined)),
                                      IconButton(
                                          tooltip: 'Remove contact',
                                          onPressed: () async {
                                            if (!await confirmRemoval(
                                                context, 'Remove ${c.name}?')) {
                                              return;
                                            }
                                            try {
                                              await ApiService
                                                  .deleteEmergencyContact(c.id);
                                              if (mounted) _reload();
                                            } catch (e) {
                                              if (context.mounted) {
                                                showMessage(context, e);
                                              }
                                            }
                                          },
                                          icon:
                                              const Icon(Icons.delete_outline))
                                    ]),
                                    Text('${c.relationship} · ${c.phoneNumber}',
                                        style: const TextStyle(
                                            color: AppTheme.muted)),
                                    const SizedBox(height: 12),
                                    _dialButton(c)
                                  ]))))
              ]);
            })
      ]));
}
