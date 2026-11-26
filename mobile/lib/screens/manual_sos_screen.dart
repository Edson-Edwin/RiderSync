import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/storage/secure_storage.dart';
import '../models/contact_phone.dart';
import '../models/emergency_contact_model.dart';
import '../models/offline_ride_pack.dart';
import '../services/api_service.dart';
import '../services/location_service.dart';
import '../services/manual_sos_service.dart';
import '../widgets/app_ui.dart';

class ManualSosScreen extends StatefulWidget {
  const ManualSosScreen({super.key});
  @override
  State<ManualSosScreen> createState() => _ManualSosScreenState();
}

class _ManualSosScreenState extends State<ManualSosScreen>
    with WidgetsBindingObserver {
  final _phone = TextEditingController();
  final _selected = <String>{};
  List<EmergencyContactModel> _contacts = [];
  Set<String>? _pending;
  SosIncident? _incident;
  SosFix? _fix;
  String? _message, _availability, _contactWarning;
  bool _busy = false,
      _fetching = false,
      _online = false,
      _cached = false,
      _pendingExpired = false;
  Timer? _poll;
  int _requestVersion = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    _poll = Timer.periodic(const Duration(seconds: 20), (_) {
      if ((_incident?.status == 'OPEN' || !_online) &&
          WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed &&
          ModalRoute.of(context)?.isCurrent == true) _status();
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _status();
  }

  @override
  void dispose() {
    _poll?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    _phone.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final status = _status();
    try {
      final draft = await ManualSosService.pending();
      if (mounted && draft != null && _incident?.status != 'OPEN') {
        setState(() {
          _pending = Set<String>.from(draft['contact_ids']);
          _pendingExpired = draft['expired'] == true;
          _selected.addAll(_pending!);
        });
      }
    } catch (_) {
      // Untracked SMS and dialing are still available with an unavailable vault.
    }
    try {
      final contacts = await ApiService.listEmergencyContacts();
      if (mounted)
        setState(() {
          _contacts = contacts;
          _cached = false;
          _contactWarning = null;
        });
    } catch (_) {
      final contacts = <String, EmergencyContactModel>{};
      try {
        final storage = await OfflinePackStorage.open(ApiService.baseUrl);
        final packs = (await storage.list())
            .map(OfflineRidePack.decode)
            .toList()
          ..sort((a, b) => b.savedAt.compareTo(a.savedAt));
        for (final pack in packs) {
          for (final c in pack.contacts) contacts.putIfAbsent(c.id, () => c);
        }
      } catch (_) {
        // A manually entered number still works.
      }
      if (mounted)
        setState(() {
          _contacts = contacts.values.toList();
          _cached = true;
          _contactWarning = contacts.isEmpty
              ? 'Contacts unavailable. Enter a number below.'
              : 'Saved ride-pack numbers may have changed. Verify the number before calling or texting.';
        });
    }
    await status;
  }

  Future<void> _status() async {
    if (_busy || _fetching) return;
    _fetching = true;
    final version = _requestVersion;
    try {
      final incident = await ManualSosService.latest();
      if (!mounted || version != _requestVersion) return;
      if (incident?.active(DateTime.now()) == true) {
        try {
          await ManualSosService.forgetDraft();
        } catch (_) {}
      }
      if (mounted && version == _requestVersion)
        setState(() {
          _incident = incident;
          _online = true;
          _availability = null;
          if (incident?.status == 'OPEN') {
            _pending = null;
            _pendingExpired = false;
          }
        });
    } catch (_) {
      if (mounted && version == _requestVersion)
        setState(() {
          _online = false;
          _availability =
              'Cannot check request status. Untracked SMS and calls are available below.';
        });
    } finally {
      _fetching = false;
    }
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    _requestVersion++;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      await action();
    } catch (e) {
      if (mounted) {
        setState(() => _message = friendlyError(e));
        showMessage(context, _message!);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<bool> _confirm(String title, String details, String confirm) async =>
      mounted &&
      await showDialog<bool>(
              context: context,
              builder: (ctx) => AlertDialog(
                      scrollable: true,
                      insetPadding: const EdgeInsets.symmetric(
                          horizontal: 16, vertical: 20),
                      title: Text(title),
                      content: SelectableText(details),
                      actions: [
                        TextButton(
                            onPressed: () => Navigator.pop(ctx, false),
                            child: const Text('Go back')),
                        FilledButton(
                            onPressed: () => Navigator.pop(ctx, true),
                            child: Text(confirm))
                      ])) ==
          true;

  Future<void> _locate() async {
    final p = await LocationService.current();
    final f = SosFix(p.latitude, p.longitude, p.accuracy, p.timestamp);
    if (!f.usable(DateTime.now()))
      throw const FormatException(
          'A recent GPS reading with known accuracy is unavailable. You can request help without location.');
    if (mounted) setState(() => _fix = f);
  }

  Future<void> _prepare() async {
    final ids = Set<String>.from(_pending ?? _selected);
    if (ids.isEmpty) return;
    final names = ids.map((id) =>
        _contacts.where((c) => c.id == id).firstOrNull?.name ??
        'Previously selected contact');
    if (!await _confirm(
        'Prepare a help request?',
        'Selected contacts: ${names.join(', ')}.\n\nRiderSync will prepare one acknowledgment link per person. Anyone who receives a forwarded link can confirm the request. You choose when to open each SMS and send it in your messaging app. No SMS has been sent.',
        'Prepare request')) return;
    if (!mounted) return;
    setState(() => _pending = ids);
    final result = await ManualSosService.create(ids);
    if (mounted)
      setState(() {
        _incident = result;
        _pending = null;
        _online = true;
        _selected.clear();
      });
  }

  Future<void> _close(String status) async {
    final incident = _incident;
    if (incident == null) return;
    final label = status == 'CANCELLED' ? 'Cancel request' : 'Resolve request';
    if (!await _confirm(
        '$label?',
        'The acknowledgment links will close. Messages you already sent stay on their phones. Contact those people to tell them what changed.',
        label)) return;
    final result = await ManualSosService.close(incident.id, status);
    if (mounted) setState(() => _incident = result);
  }

  Future<void> _openSms(String number, {SosReceipt? receipt}) async {
    final phone = normalizedPhone(number);
    if (phone == null)
      throw const FormatException('Enter a valid phone number.');
    Uri? link;
    final incident = _incident;
    if (receipt != null && incident != null) {
      final current = await ManualSosService.latest();
      if (!mounted) return;
      setState(() => _incident = current);
      if (current == null ||
          current.id != incident.id ||
          !current.active(DateTime.now())) {
        throw const FormatException(
            'This request is closed or expired. Prepare a new request if you need help.');
      }
      final checked =
          current.recipients.where((r) => r.id == receipt.id).firstOrNull;
      if (checked == null || checked.status == 'ACKNOWLEDGED')
        throw const FormatException(
            'The recipient status changed. Review the current request.');
      link = sosAckLink(ManualSosService.origin, checked.ackPath);
      if (link == null)
        throw const FormatException(
            'No valid acknowledgment link is available. Use untracked SMS below.');
    }

    final now = DateTime.now();
    final fix = _fix;
    if (fix != null && !fix.usable(now)) {
      if (mounted) setState(() => _fix = null);
      throw const FormatException(
          'The GPS reading expired. Get a new fix or review the SMS again without location.');
    }
    final body = sosMessage(fix: fix, acknowledgment: link, now: now);
    final review = link == null
        ? body
        : 'Anyone who receives this link can confirm the request. Send it only to the intended contact.\n\n$body';
    if (!await _confirm('Review SMS to $phone', review, 'Open SMS composer'))
      return;
    if (!mounted) return;
    if (fix != null && !fix.usable(DateTime.now())) {
      setState(() => _fix = null);
      throw const FormatException(
          'The location expired while reviewing. Get a new GPS fix or review the SMS without location.');
    }
    if (link != null && incident != null && !incident.active(DateTime.now())) {
      throw const FormatException(
          'This acknowledgment link expired during review.');
    }
    bool opened = false;
    try {
      opened = await launchUrl(sosComposer(phone, body),
          mode: LaunchMode.externalApplication);
    } catch (_) {}
    String status = opened
        ? 'SMS composer opened. Check the message and send it there. Delivery is unconfirmed.'
        : 'SMS composer unavailable. Copy the message or call this person.';
    if (receipt != null && incident != null) {
      try {
        final updated = await ManualSosService.attempt(incident.id, receipt.id,
            opened ? 'COMPOSER_OPENED' : 'COMPOSER_FAILED');
        if (mounted) setState(() => _incident = updated);
      } catch (_) {
        status +=
            ' RiderSync could not record this attempt. Check status before retrying.';
      }
    }
    if (!mounted) return;
    setState(() => _message = status);
    showMessage(context, status);
    if (!opened &&
        await _confirm('Copy the reviewed SMS?', body, 'Copy message')) {
      await Clipboard.setData(ClipboardData(text: body));
    }
  }

  Future<void> _call(String number) async {
    final phone = normalizedPhone(number);
    if (phone == null)
      throw const FormatException('Enter a valid phone number.');
    if (!await launchUrl(Uri(scheme: 'tel', path: phone),
        mode: LaunchMode.externalApplication)) {
      throw FormatException(
          'No dialer is available. Call $phone from your phone.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final incident = _incident;
    final open = incident?.active(DateTime.now()) == true;
    final trusted = ManualSosService.origin != null;
    return Scaffold(
        appBar: AppBar(title: const Text('Manual help request'), actions: [
          IconButton(
              tooltip: 'Refresh request and contacts',
              onPressed: _busy ? null : _load,
              icon: const Icon(Icons.refresh))
        ]),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          const Text(
              'Ask someone you trust for help. You send each message yourself. RiderSync does not dispatch emergency services.'),
          if (_availability != null) Text(_availability!),
          if (_contactWarning != null) Text(_contactWarning!),
          if (!trusted)
            const Text(
                'Acknowledgment links are unavailable in this build. Use untracked SMS or call.'),
          const SizedBox(height: 12),
          Text('Optional GPS for your SMS',
              style: Theme.of(context).textTheme.titleMedium),
          if (_fix != null)
            Text(
                '${_fix!.latitude.toStringAsFixed(5)}, ${_fix!.longitude.toStringAsFixed(5)} · ±${_fix!.accuracy.ceil()} m · measured ${_fix!.measured.toLocal()}'),
          Wrap(children: [
            TextButton(
                onPressed: _busy ? null : () => _run(_locate),
                child: Text(
                    _fix == null ? 'Add current location' : 'Refresh GPS')),
            if (_fix != null)
              TextButton(
                  onPressed: _busy ? null : () => setState(() => _fix = null),
                  child: const Text('Remove location'))
          ]),
          if (incident != null) ...[
            Text(
                'Latest request · ${sosStatusLabels[incident.status == 'OPEN' && !open ? 'EXPIRED' : incident.status] ?? incident.status}',
                style: Theme.of(context).textTheme.titleLarge),
            Text('Acknowledgment links expire ${incident.expires.toLocal()}.'),
            for (final r in incident.recipients)
              ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(r.name),
                  subtitle: Semantics(
                      liveRegion: true,
                      label:
                          '${r.name}: ${sosStatusLabels[r.status] ?? 'Delivery unconfirmed'}. ${r.phone}',
                      excludeSemantics: true,
                      child: Text(
                          '${r.phone}\n${sosStatusLabels[r.status] ?? 'Delivery unconfirmed'}')),
                  trailing: open &&
                          _online &&
                          trusted &&
                          r.status != 'ACKNOWLEDGED'
                      ? IconButton(
                          tooltip: 'Review SMS to ${r.name}',
                          icon: const Icon(Icons.sms_outlined),
                          onPressed: _busy
                              ? null
                              : () => _run(() => _openSms(r.phone, receipt: r)))
                      : null),
            if (open)
              Wrap(children: [
                OutlinedButton(
                    onPressed: !_online || _busy
                        ? null
                        : () => _run(() => _close('RESOLVED')),
                    child: const Text('Resolve request')),
                TextButton(
                    onPressed: !_online || _busy
                        ? null
                        : () => _run(() => _close('CANCELLED')),
                    child: const Text('Cancel request')),
              ]),
          ],
          if (!open && trusted && (_online || _pending != null)) ...[
            const Divider(),
            Text('Choose recipients',
                style: Theme.of(context).textTheme.titleMedium),
            for (final c in _contacts)
              CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(c.name),
                  subtitle: Text(c.phoneNumber),
                  value: (_pending ?? _selected).contains(c.id),
                  onChanged: _busy ||
                          _pending != null ||
                          _cached ||
                          normalizedPhone(c.phoneNumber) == null
                      ? null
                      : (v) => setState(() {
                            if (v == true) {
                              _selected.add(c.id);
                            } else {
                              _selected.remove(c.id);
                            }
                          })),
            if (_pendingExpired)
              const Text(
                  'The unfinished draft expired. Check status and discard it before preparing a new request.'),
            FilledButton(
                onPressed: _busy ||
                        !_online ||
                        _pendingExpired ||
                        (_pending ?? _selected).isEmpty
                    ? null
                    : () => _run(_prepare),
                child: Text(_pending == null
                    ? 'Review help request'
                    : 'Retry original request')),
            if (_pending != null)
              TextButton(
                  onPressed: _busy || !_online
                      ? null
                      : () => _run(() async {
                            final latest = await ManualSosService.latest();
                            if (latest?.active(DateTime.now()) == true) {
                              if (mounted) setState(() => _incident = latest);
                              return;
                            }
                            if (!await _confirm(
                                'Discard unfinished request?',
                                'This forgets the saved retry on this device.',
                                'Discard draft')) return;
                            await ManualSosService.forgetDraft();
                            if (mounted)
                              setState(() {
                                _pending = null;
                                _pendingExpired = false;
                                _selected.clear();
                              });
                          }),
                  child: const Text('Discard unfinished draft')),
          ],
          const Divider(),
          Text('Untracked SMS or call',
              style: Theme.of(context).textTheme.titleMedium),
          const Text(
              'These actions open your phone apps. Cellular service may still be required. Delivery and replies are not tracked here.'),
          for (final c in _contacts)
            ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(c.name),
                subtitle: Text(c.phoneNumber),
                trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                  IconButton(
                      tooltip: 'Untracked SMS to ${c.name}',
                      onPressed: _busy
                          ? null
                          : () => _run(() => _openSms(c.phoneNumber)),
                      icon: const Icon(Icons.sms_outlined)),
                  IconButton(
                      tooltip: 'Call ${c.name}',
                      onPressed:
                          _busy ? null : () => _run(() => _call(c.phoneNumber)),
                      icon: const Icon(Icons.phone_outlined)),
                ])),
          TextField(
              controller: _phone,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(labelText: 'Phone number')),
          Wrap(children: [
            TextButton(
                onPressed:
                    _busy ? null : () => _run(() => _openSms(_phone.text)),
                child: const Text('Review untracked SMS')),
            TextButton(
                onPressed: _busy ? null : () => _run(() => _call(_phone.text)),
                child: const Text('Open dialer')),
          ]),
          if (_message != null)
            Semantics(liveRegion: true, child: Text(_message!)),
        ]));
  }
}
