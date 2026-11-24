import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../core/storage/secure_storage.dart';
import '../services/api_service.dart';
import '../services/event_operations_service.dart';
import '../widgets/app_ui.dart';

/// A resumed screen must establish authorization again before rendering staff or pass data.
mixin _PrivateEventView<T extends StatefulWidget>
    on State<T>, WidgetsBindingObserver {
  late final int account = SecureStorage.sessionGeneration;
  bool foreground = true;
  int generation = 0;
  bool get present =>
      mounted && foreground && account == SecureStorage.sessionGeneration;
  bool current(int request) => present && request == generation;
  void reload();
  void clearPrivate();
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    foreground = state == AppLifecycleState.resumed;
    generation++;
    if (foreground) {
      if (present) reload();
    } else if (mounted) {
      clearPrivate();
    }
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }
}

Future<bool> _confirm(
        BuildContext context, String title, String body, String action) async =>
    await showDialog<bool>(
        context: context,
        builder: (c) =>
            AlertDialog(title: Text(title), content: Text(body), actions: [
              TextButton(
                  onPressed: () => Navigator.pop(c, false),
                  child: const Text('Back')),
              FilledButton(
                  onPressed: () => Navigator.pop(c, true), child: Text(action)),
            ])) ??
    false;
String _roleName(String? role) => switch (role) {
      'COHOST' => 'Co-host',
      'CHECK_IN' => 'Check-in volunteer',
      'OWNER' => 'Event owner',
      _ => 'Staff'
    };

class EventStaffInboxScreen extends StatefulWidget {
  const EventStaffInboxScreen({super.key});
  @override
  State<EventStaffInboxScreen> createState() => _InboxState();
}

class _InboxState extends State<EventStaffInboxScreen>
    with WidgetsBindingObserver, _PrivateEventView<EventStaffInboxScreen> {
  List<Map<String, dynamic>>? _items;
  int _page = 0;
  bool _more = false;
  String? _error, _identity;
  @override
  void initState() {
    super.initState();
    reload();
  }

  @override
  void clearPrivate() => setState(() {
        _items = null;
        _error = null;
        _identity = null;
      });
  @override
  void reload() {
    _read(_page);
  }

  Future<void> _read(int page) async {
    final req = ++generation;
    try {
      final result = await EventOps.assignments(page);
      if (!current(req)) return;
      if (page > 0 && result.rows.isEmpty) {
        await _read(page - 1);
        return;
      }
      setState(() {
        _items = result.rows;
        _more = result.hasMore;
        _page = page;
        _error = null;
      });
      try {
        final profile = await ApiService.getProfile();
        if (current(req)) setState(() => _identity = profile.id);
      } catch (_) {
        if (current(req)) setState(() => _identity = null);
      }
    } catch (e) {
      if (current(req))
        setState(() {
          _items = null;
          _error = friendlyError(e);
        });
    }
  }

  Future<void> _accountId() async {
    final req = generation;
    try {
      final me = await ApiService.getProfile();
      if (!current(req)) return;
      await Clipboard.setData(ClipboardData(text: me.id));
      if (current(req)) showMessage(context, 'Your account ID was copied.');
    } catch (e) {
      if (current(req)) showMessage(context, friendlyError(e));
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('My event staff'), actions: [
        IconButton(
            tooltip: 'Refresh invitations',
            onPressed: reload,
            icon: const Icon(Icons.refresh))
      ]),
      body: !present
          ? const SizedBox.shrink()
          : ListView(padding: const EdgeInsets.all(16), children: [
              if (_identity != null)
                SelectableText('My RiderSync account ID: $_identity'),
              OutlinedButton(
                  onPressed: _accountId,
                  child: const Text('Copy my account ID for an invitation')),
              if (_error != null)
                StatePanel(
                    title: 'Couldn’t load invitations',
                    message: _error!,
                    onAction: reload)
              else if (_items == null)
                const LoadingPanel()
              else if (_items!.isEmpty)
                const Text('Your event staff invitations will appear here.')
              else
                for (final item in _items!)
                  ListTile(
                      title: Text(item['title']),
                      subtitle: Text(
                          '${_roleName(item['role'])} · ${item['accepted'] == true ? 'Accepted' : 'Invitation'}'),
                      onTap: () async {
                        await Navigator.push(
                            context,
                            MaterialPageRoute(
                                builder: (_) => EventOperationsScreen(
                                    eventId: item['event_id'],
                                    title: item['title'])));
                        if (present) reload();
                      }),
              if (_items != null && (_page > 0 || _more))
                Wrap(children: [
                  TextButton(
                      onPressed: _page > 0 ? () => _read(_page - 1) : null,
                      child: const Text('Previous assignments')),
                  TextButton(
                      onPressed: _more ? () => _read(_page + 1) : null,
                      child: const Text('Next assignments')),
                ]),
            ]));
}

class EventEntryPassScreen extends StatefulWidget {
  final String eventId, title;
  final bool referenceOnly;
  const EventEntryPassScreen(
      {super.key,
      required this.eventId,
      required this.title,
      this.referenceOnly = false});
  @override
  State<EventEntryPassScreen> createState() => _PassState();
}

class _PassState extends State<EventEntryPassScreen>
    with WidgetsBindingObserver, _PrivateEventView<EventEntryPassScreen> {
  String? _code, _error, _reference;
  Timer? _timer;
  @override
  void initState() {
    super.initState();
    reload();
    _timer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (present) reload();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  void clearPrivate() => setState(() {
        _code = null;
        _reference = null;
        _error = null;
      });
  @override
  void reload() {
    _read();
  }

  Future<void> _read() async {
    final req = ++generation;
    try {
      final api = EventOps(widget.eventId);
      if (widget.referenceOnly) {
        final access = await api.access();
        if (access.guestRef == null)
          throw const FormatException(
              'No current guest reference for this event.');
        if (current(req))
          setState(() {
            _reference = access.guestRef;
            _code = null;
            _error = null;
          });
      } else {
        final pass = await api.entryPass();
        if (current(req))
          setState(() {
            _code = pass.code;
            _reference = pass.guestRef;
            _error = null;
          });
      }
    } catch (e) {
      if (current(req))
        setState(() {
          _code = null;
          _reference = null;
          _error = friendlyError(e);
        });
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: Text(
              widget.referenceOnly ? 'My guest reference' : 'My entry pass')),
      body: !present
          ? const SizedBox.shrink()
          : ListView(padding: const EdgeInsets.all(20), children: [
              Text(widget.title, style: Theme.of(context).textTheme.titleLarge),
              if (_reference != null) ...[
                const Text('Guest reference for this event'),
                SelectableText(_reference!),
                const Text(
                    'Share this reference with the event organizer about your RSVP. Admission requires a valid entry pass.'),
              ],
              if (_error != null)
                StatePanel(
                    title: widget.referenceOnly
                        ? 'Guest reference unavailable'
                        : 'Pass unavailable',
                    message: _error!,
                    onAction: reload)
              else if (_code == null && _reference == null)
                const LoadingPanel()
              else if (_code != null) ...[
                const Text(
                    'Show this private pass at the door. It applies only to your confirmed free RSVP.'),
                Center(
                    child: Semantics(
                        label: 'Private event entry QR code',
                        child: ColoredBox(
                            color: Colors.white,
                            child: Padding(
                                padding: const EdgeInsets.all(12),
                                child: QrImageView(
                                    data: _code!,
                                    size: 204,
                                    backgroundColor: Colors.white))))),
                const Text('Entry code'),
                SelectableText(_code!),
                TextButton(
                    onPressed: () async {
                      await Clipboard.setData(ClipboardData(text: _code!));
                      if (present)
                        showMessage(context,
                            'Entry code copied. Share it only with the check-in volunteer.');
                    },
                    child: const Text('Copy private entry code')),
              ],
            ]));
}

class EventOperationsScreen extends StatefulWidget {
  final String eventId, title;
  const EventOperationsScreen(
      {super.key, required this.eventId, required this.title});
  @override
  State<EventOperationsScreen> createState() => _OpsState();
}

class _OpsState extends State<EventOperationsScreen>
    with WidgetsBindingObserver, _PrivateEventView<EventOperationsScreen> {
  late final _api = EventOps(widget.eventId);
  late final _door = EventCheckIn(_api);
  final _ticket = TextEditingController();
  EventStaffRole? _role;
  List<EventGuest> _guests = [];
  List<Map<String, dynamic>> _staff = [];
  int _page = 0, _staffPage = 0;
  bool _more = false, _staffMore = false, _busy = false, _pending = false;
  String? _error, _result, _offered;
  Timer? _timer;
  @override
  void initState() {
    super.initState();
    reload();
    _timer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (present && !_busy && ModalRoute.of(context)?.isCurrent == true)
        _load(_page);
    });
  }

  @override
  void dispose() {
    _ticket.dispose();
    _timer?.cancel();
    super.dispose();
  }

  @override
  void clearPrivate() {
    _ticket.clear();
    setState(() {
      _role = null;
      _offered = null;
      _guests = [];
      _staff = [];
      _pending = false;
      _error = null;
      _result = null;
      _busy = false;
    });
  }

  @override
  void reload() {
    _load(_page);
  }

  Future<void> _load(int page, {String? error, int? staffPage}) async {
    final targetStaff = staffPage ?? _staffPage;
    final req = ++generation;
    try {
      final access = await _api.access();
      final role = access.role;
      if (!current(req)) return;
      // Drop privileges immediately if a new role was assigned.
      if (_role != role)
        setState(() {
          _role = role;
          _staff = [];
          _guests = [];
          _result = null;
          _ticket.clear();
        });
      final guests = role.managesGuests ? await _api.guests(page) : null;
      final staff =
          role == EventStaffRole.owner ? await _api.staff(targetStaff) : null;
      final held = role.admits ? await _door.restore() : null;
      if (!current(req)) return;
      if (!role.admits) {
        await _door.clear();
      }
      if (!current(req)) return;
      if (page > 0 && guests != null && guests.rows.isEmpty) {
        await _load(page - 1, error: error, staffPage: targetStaff);
        return;
      }
      if (targetStaff > 0 && staff != null && staff.rows.isEmpty) {
        await _load(page, error: error, staffPage: targetStaff - 1);
        return;
      }
      if (held != null) _ticket.text = held.code;
      setState(() {
        _offered = access.offered;
        _page = page;
        _guests = guests?.rows ?? [];
        _more = guests?.hasMore ?? false;
        _staff = staff?.rows ?? [];
        _staffPage = staff == null ? 0 : targetStaff;
        _staffMore = staff?.hasMore ?? false;
        _pending = held != null;
        _error = error;
      });
    } catch (e) {
      if (current(req)) {
        _ticket.clear();
        setState(() {
          _role = null;
          _staff = [];
          _guests = [];
          _pending = false;
          _error =
              error == null ? friendlyError(e) : '$error\n${friendlyError(e)}';
          _result = null;
        });
      }
    }
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy || !present) return;
    final req = ++generation;
    setState(() {
      _busy = true;
      _error = null;
      _result = null;
    });
    try {
      await action();
      if (current(req)) await _load(_page);
    } catch (e) {
      if (current(req)) await _load(_page, error: friendlyError(e));
    } finally {
      if (present) setState(() => _busy = false);
    }
  }

  Future<void> _admit() async {
    if (_busy || _role?.admits != true || !present) return;
    final req = ++generation;
    setState(() {
      _busy = true;
      _error = null;
      _result = null;
    });
    try {
      final status = await _door.check(_ticket.text);
      if (!current(req)) return;
      _ticket.clear();
      setState(() {
        _pending = false;
        _result = status == 'ADMITTED'
            ? 'Admitted for this check.'
            : 'Already admitted. Do not admit a second time.';
      });
      await _load(_page);
    } catch (e) {
      if (current(req))
        await _load(_page,
            error: 'Admission is not confirmed. ${friendlyError(e)}');
    } finally {
      if (present) setState(() => _busy = false);
    }
  }

  Future<void> _guest(EventGuest guest, bool approve) async {
    final g = generation;
    final verb = approve ? 'Approve guest' : 'Cancel RSVP';
    if (!await _confirm(
            context,
            '$verb?',
            approve
                ? 'Confirm a place for guest ${guest.reference} if capacity and waitlist order allow.'
                : 'Remove guest ${guest.reference} from this event and invalidate their free pass.',
            verb) ||
        !current(g)) return;
    await _run(() => _api.manageGuest(guest.id, approve: approve));
  }

  Future<void> _staffDialog({String? id, String? role}) async {
    final g = generation;
    final chosen = await showDialog<({String id, String role})>(
        context: context,
        builder: (_) => _InviteDialog(id: id, currentRole: role));
    if (chosen == null || !current(g)) return;
    await _run(() => _api.invite(chosen.id, chosen.role));
  }

  Future<void> _removeStaff(Map staff) async {
    final g = generation;
    if (!await _confirm(
            context,
            'Remove staff access?',
            'Account ${staff['user_id']} will lose its event staff permissions.',
            'Remove access') ||
        !current(g)) return;
    await _run(() => _api.revoke(staff['user_id']));
  }

  Future<void> _export() async {
    final g = generation;
    if (!await _confirm(
            context,
            'Copy guest CSV?',
            'Event-specific guest references, RSVP statuses and check-in flags will be copied to your device clipboard.',
            'Copy CSV') ||
        !current(g)) return;
    await _run(() async {
      final req = generation;
      final text = await _api.exportCsv(
          stillAuthorized: () => current(req) && _role == EventStaffRole.owner);
      if (!current(req)) return;
      await Clipboard.setData(ClipboardData(text: text));
      if (current(req)) showMessage(context, 'Guest CSV copied.');
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Event operations'), actions: [
        IconButton(
            tooltip: 'Refresh permissions',
            onPressed: _busy ? null : reload,
            icon: const Icon(Icons.refresh))
      ]),
      body: !present
          ? const SizedBox.shrink()
          : ListView(padding: const EdgeInsets.all(16), children: [
              Text(widget.title, style: Theme.of(context).textTheme.titleLarge),
              if (_busy) const LinearProgressIndicator(),
              if (_error != null)
                StatePanel(
                    title: 'Check the event information',
                    message: _error!,
                    onAction: _busy ? null : reload),
              if (_role == null && _error == null) const LoadingPanel(),
              if (_role == EventStaffRole.none)
                const Text(
                    'Your account has no staff permissions for this event.'),
              if (_role == EventStaffRole.invited) ...[
                Text('Invitation: ${_roleName(_offered)}'),
                Text(_offered == 'COHOST'
                    ? 'Co-hosts can manage guests and check passes.'
                    : 'Check-in volunteers can verify a guest’s pass at the door.'),
                FilledButton(
                    onPressed:
                        _busy || !{'COHOST', 'CHECK_IN'}.contains(_offered)
                            ? null
                            : () {
                                final offer = _offered!;
                                _run(() => _api.accept(offer));
                              },
                    child: const Text('Accept staff invitation')),
              ],
              if (_role?.admits == true) ...[
                const SizedBox(height: 12),
                Text('Door check-in',
                    style: Theme.of(context).textTheme.titleMedium),
                const Text(
                    'Paste the guest’s free entry code. Admit them only after online confirmation.'),
                TextField(
                    controller: _ticket,
                    enabled: !_busy && !_pending,
                    autocorrect: false,
                    enableSuggestions: false,
                    decoration: const InputDecoration(
                        labelText: 'Entry code', hintText: 'RS1-…'),
                    onChanged: (_) {
                      if (_result != null) setState(() => _result = null);
                    }),
                if (_pending)
                  const Text(
                      'Admission is unconfirmed. Reconnect and retry this same guest before checking another.'),
                FilledButton(
                    onPressed: _busy ? null : _admit,
                    child: Text(_pending
                        ? 'Retry same check'
                        : 'Check admission online')),
                if (_result != null)
                  Semantics(liveRegion: true, child: Text(_result!)),
              ],
              if (_role?.managesGuests == true) ...[
                const Divider(),
                Text('Guests', style: Theme.of(context).textTheme.titleMedium),
                if (_guests.isEmpty) const Text('No guests on this page.'),
                for (final guest in _guests)
                  Card(
                      child: Padding(
                          padding: const EdgeInsets.all(10),
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                SelectableText(guest.reference),
                                Text(
                                    '${guest.status} · ${guest.checkedIn ? 'Checked in' : 'Not checked in'}'),
                                Wrap(children: [
                                  if (guest.canApprove)
                                    TextButton(
                                        onPressed: _busy
                                            ? null
                                            : () => _guest(guest, true),
                                        child: const Text('Approve guest')),
                                  if (guest.canCancel)
                                    TextButton(
                                        onPressed: _busy
                                            ? null
                                            : () => _guest(guest, false),
                                        child: const Text('Cancel RSVP')),
                                ]),
                              ]))),
                if (_page > 0 || _more)
                  Wrap(children: [
                    TextButton(
                        onPressed:
                            _busy || _page == 0 ? null : () => _load(_page - 1),
                        child: const Text('Previous guests')),
                    TextButton(
                        onPressed:
                            _busy || !_more ? null : () => _load(_page + 1),
                        child: const Text('Next guests')),
                  ]),
              ],
              if (_role == EventStaffRole.owner) ...[
                const Divider(),
                Text('Staff', style: Theme.of(context).textTheme.titleMedium),
                for (final user in _staff)
                  ListTile(
                      title: SelectableText(user['user_id']),
                      subtitle: Text(
                          '${_roleName(user['role'])} · ${user['accepted'] == true ? 'Accepted' : 'Invitation pending'}'),
                      trailing: PopupMenuButton<String>(
                          enabled: !_busy,
                          onSelected: (action) {
                            if (action == 'change') {
                              _staffDialog(
                                  id: user['user_id'], role: user['role']);
                            } else {
                              _removeStaff(user);
                            }
                          },
                          itemBuilder: (_) => const [
                                PopupMenuItem(
                                    value: 'change',
                                    child: Text('Change role')),
                                PopupMenuItem(
                                    value: 'revoke',
                                    child: Text('Remove access')),
                              ])),
                if (_staffPage > 0 || _staffMore)
                  Wrap(children: [
                    TextButton(
                        onPressed: _busy || _staffPage == 0
                            ? null
                            : () => _load(_page, staffPage: _staffPage - 1),
                        child: const Text('Previous staff')),
                    TextButton(
                        onPressed: _busy || !_staffMore
                            ? null
                            : () => _load(_page, staffPage: _staffPage + 1),
                        child: const Text('Next staff')),
                  ]),
                OutlinedButton(
                    onPressed: _busy ? null : () => _staffDialog(),
                    child: const Text('Invite event staff')),
                OutlinedButton(
                    onPressed: _busy ? null : _export,
                    child: const Text('Copy guest CSV')),
              ],
            ]));
}

class _InviteDialog extends StatefulWidget {
  final String? id, currentRole;
  const _InviteDialog({this.id, this.currentRole});
  @override
  State<_InviteDialog> createState() => _InviteDialogState();
}

class _InviteDialogState extends State<_InviteDialog> {
  late final input = TextEditingController(text: widget.id);
  late String role = widget.currentRole == 'COHOST' ? 'COHOST' : 'CHECK_IN';
  String? error;
  @override
  void dispose() {
    input.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
          scrollable: true,
          title: Text(
              widget.id == null ? 'Invite event staff' : 'Change staff role'),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            TextField(
                controller: input,
                enabled: widget.id == null,
                decoration: InputDecoration(
                    labelText: 'RiderSync account ID', errorText: error)),
            DropdownButtonFormField<String>(
                initialValue: role,
                decoration: const InputDecoration(labelText: 'Staff role'),
                items: const [
                  DropdownMenuItem(
                      value: 'CHECK_IN', child: Text('Check-in volunteer')),
                  DropdownMenuItem(value: 'COHOST', child: Text('Co-host'))
                ],
                onChanged: (v) {
                  if (v != null) setState(() => role = v);
                }),
            Text(role == 'CHECK_IN'
                ? 'Can check entry codes at the door.'
                : 'Can approve or cancel guest RSVPs and check entry codes.'),
            const Text(
                'The invited person must accept the role, including after a role change.'),
          ]),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('Back')),
            FilledButton(
                onPressed: () {
                  if (!validStaffId(input.text)) {
                    setState(
                        () => error = 'Enter a valid RiderSync account ID.');
                    return;
                  }
                  Navigator.pop(context, (id: input.text.trim(), role: role));
                },
                child: Text(widget.id == null ? 'Invite' : 'Save role'))
          ]);
}
