import 'club_tools/polls.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import '../core/network/request_id.dart';
import '../core/errors/exceptions.dart';
import '../core/storage/secure_storage.dart';
import '../services/api_service.dart';
import '../services/club_service.dart';
import '../widgets/app_ui.dart';
import 'club_series_screen.dart';
import 'club_tools/duties_routes.dart';
import 'club_tools/private_records.dart';
import 'club_tools/ride_welcome.dart';

Future<bool> confirmClubAction(BuildContext context, String title,
        String message, String action) async =>
    await showDialog<bool>(
        context: context,
        builder: (ctx) =>
            AlertDialog(title: Text(title), content: Text(message), actions: [
              TextButton(
                  onPressed: () => Navigator.pop(ctx, false),
                  child: const Text('Back')),
              FilledButton(
                  onPressed: () => Navigator.pop(ctx, true),
                  child: Text(action))
            ])) ??
    false;

Future<String?> _input(BuildContext context,
    {required String title,
    required String label,
    required String action,
    required int limit,
    required String? Function(String) validate,
    bool email = false}) async {
  var value = '', submitted = false;
  return showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
          builder: (ctx, update) => AlertDialog(
                  title: Text(title),
                  content: TextField(
                      autofocus: true,
                      maxLength: limit,
                      keyboardType: email
                          ? TextInputType.emailAddress
                          : TextInputType.text,
                      autocorrect: !email,
                      decoration: InputDecoration(
                          labelText: label,
                          errorText: submitted ? validate(value) : null),
                      onChanged: (s) => update(() => value = s)),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(ctx),
                        child: const Text('Cancel')),
                    FilledButton(
                        onPressed: () {
                          final issue = validate(value);
                          if (issue != null) {
                            update(() => submitted = true);
                            return;
                          }
                          Navigator.pop(ctx, value.trim());
                        },
                        child: Text(action))
                  ])));
}

class ClubsScreen extends StatefulWidget {
  final bool guest;
  const ClubsScreen({super.key, this.guest = false});
  @override
  State<ClubsScreen> createState() => _ClubsScreenState();
}

class _ClubsScreenState extends State<ClubsScreen> with WidgetsBindingObserver {
  final _query = TextEditingController();
  final _account = SecureStorage.sessionGeneration;
  List<ClubSummary> _items = [];
  late bool _mine = !widget.guest;
  bool _busy = false, _creating = false, _more = false, _active = true;
  int _page = 0, _generation = 0;
  Timer? _debounce;
  String? _error, _createName, _createKey;
  bool get present =>
      mounted && _active && _account == SecureStorage.sessionGeneration;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _debounce?.cancel();
    _query.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    _generation++;
    if (_active)
      _load();
    else {
      _debounce?.cancel();
      setState(() {
        _items = [];
        _more = false;
        _busy = false;
      });
    }
  }

  Future<void> _load({bool next = false}) async {
    final g = ++_generation, n = next ? _page + 1 : 0;
    setState(() {
      _busy = true;
      _error = null;
      if (!next) {
        _more = false;
        _items = [];
      }
    });
    try {
      final result = await Clubs.list(
          mine: _mine, query: _query.text, page: n, guest: widget.guest);
      if (!present || g != _generation) return;
      setState(() {
        _items = [
          if (next) ..._items,
          ...result.items
              .where((s) => !next || !_items.any((e) => e.id == s.id))
        ];
        _page = n;
        _more = result.hasMore;
      });
    } catch (e) {
      if (present && g == _generation)
        setState(() => _error = friendlyError(e));
    } finally {
      if (present && g == _generation) setState(() => _busy = false);
    }
  }

  Future<void> _open(String id) async {
    await Navigator.push(context,
        MaterialPageRoute(builder: (_) => ClubWorkspaceScreen(id: id)));
    if (present) await _load();
  }

  Future<void> _create() async {
    final name = await _input(context,
        title: 'Create a club',
        label: 'Public club name',
        action: 'Create club',
        limit: 80,
        validate: (s) =>
            s.trim().length < 2 ? 'Enter at least two characters.' : null);
    if (name == null || !present) return;
    if (name != _createName) {
      _createKey = newRequestId();
      _createName = name;
    }
    setState(() {
      _creating = true;
      _error = null;
    });
    try {
      final club = await Clubs.create(name, _createKey!);
      if (!present) return;
      _createName = null;
      _createKey = null;
      await _open(club.id);
    } catch (e) {
      if (present) setState(() => _error = friendlyError(e));
    } finally {
      if (present) setState(() => _creating = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Riding clubs'), actions: [
        IconButton(
            tooltip: 'Refresh clubs',
            onPressed: _busy ? null : _load,
            icon: const Icon(Icons.refresh))
      ]),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        if (!widget.guest)
          SegmentedButton<bool>(
              segments: const [
                ButtonSegment(value: true, label: Text('My clubs')),
                ButtonSegment(value: false, label: Text('Discover'))
              ],
              selected: {
                _mine
              },
              onSelectionChanged: (v) {
                _debounce?.cancel();
                setState(() => _mine = v.first);
                _load();
              }),
        if (!_mine)
          TextField(
              controller: _query,
              decoration:
                  const InputDecoration(labelText: 'Search public club names'),
              onChanged: (_) {
                _debounce?.cancel();
                ++_generation;
                setState(() {
                  _items = [];
                  _busy = true;
                  _more = false;
                });
                _debounce =
                    Timer(const Duration(milliseconds: 350), () => _load());
              }),
        if (_busy || _creating) const LinearProgressIndicator(),
        if (_error != null) Text(_error!),
        if (!_busy && _items.isEmpty && _error == null)
          Text(_mine
              ? 'Your club invitations, requests and memberships appear here.'
              : 'No clubs found.'),
        for (final c in _items)
          ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(c.name),
              subtitle: widget.guest
                  ? null
                  : Text(c.accepted
                      ? clubRoles[c.role] ?? 'Member'
                      : clubStatuses[c.status] ?? c.status),
              trailing: widget.guest ? null : const Icon(Icons.chevron_right),
              onTap: widget.guest ? null : () => _open(c.id)),
        if (_more)
          TextButton(
              onPressed: _busy ? null : () => _load(next: true),
              child: const Text('Load more clubs')),
        const SizedBox(height: 12),
        if (widget.guest)
          OutlinedButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Sign in to join a club'))
        else
          OutlinedButton.icon(
              onPressed: _creating ? null : _create,
              icon: const Icon(Icons.group_add_outlined),
              label: const Text('Create a club')),
      ]));
}

class ClubWorkspaceScreen extends StatefulWidget {
  final String id;
  const ClubWorkspaceScreen({super.key, required this.id});
  @override
  State<ClubWorkspaceScreen> createState() => _ClubWorkspaceScreenState();
}

const _actions = {
  'approve': 'Approve request',
  'reject': 'Decline request',
  'remove': 'Remove from club',
  'promote': 'Make organizer',
  'demote': 'Make member',
  'transfer': 'Offer ownership'
};

class _ClubWorkspaceScreenState extends State<ClubWorkspaceScreen>
    with WidgetsBindingObserver {
  late final api = Clubs(widget.id);
  ClubWorkspace? _club;
  String? _me, _error;
  bool _busy = false, _active = true;
  int _generation = 0;
  final _account = SecureStorage.sessionGeneration;
  Timer? _poll;
  bool get present =>
      mounted && _active && _account == SecureStorage.sessionGeneration;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    _poll = Timer.periodic(const Duration(seconds: 30), (_) {
      if (present && !_busy && ModalRoute.of(context)?.isCurrent == true)
        _load();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    _generation++;
    if (_active)
      _load();
    else
      setState(() {
        _club = null;
        _me = null;
        _busy = false;
      });
  }

  Future<void> _load() async {
    final g = ++_generation;
    try {
      final c = await api.read();
      if (!present || g != _generation) return;
      setState(() {
        _club = c;
        _error = null;
      });
      if (c.reviewsMembership && _me == null) {
        try {
          final user = await ApiService.getProfile();
          if (present && g == _generation) setState(() => _me = user.id);
        } on NetworkException {
          return;
        } on ServerException catch (e) {
          if ((e.statusCode ?? 500) >= 500) return;
          rethrow;
        }
      }
    } catch (e) {
      if (present && g == _generation)
        setState(() {
          _club = null;
          _me = null;
          _error = friendlyError(e);
        });
    }
  }

  Future<void> _write(Future<ClubWorkspace> Function() action) async {
    if (_busy || !present) return;
    final g = ++_generation;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final c = await action();
      if (!present || g != _generation) return;
      setState(() => _club = c);
      if (c.reviewsMembership && _me == null) await _load();
    } catch (e) {
      if (present && g == _generation) {
        await _load();
        if (present) setState(() => _error = friendlyError(e));
      }
    } finally {
      if (present) setState(() => _busy = false);
    }
  }

  Future<void> _openTool(Widget Function(String actor) page) async {
    if (!present || _busy || _club?.accepted != true) return;
    setState(() => _busy = true);
    try {
      final actor = _me ?? (await ApiService.getProfile()).id;
      if (!mounted || !present || _club?.accepted != true) return;
      _me = actor;
      await Navigator.push(
          context, MaterialPageRoute(builder: (_) => page(actor)));
      if (present) await _load();
    } catch (e) {
      if (present) setState(() => _error = friendlyError(e));
    } finally {
      if (present) setState(() => _busy = false);
    }
  }

  Future<void> _leave(ClubWorkspace c, {required bool dissolve}) async {
    final action = dissolve ? 'Dissolve club' : 'Leave club';
    final reason = dissolve
        ? 'Remove this club, all weekly plans and any pending invitations or requests. Published rides and historical attendance stay recorded.'
        : 'Your club membership will end. Your existing ride memberships and attendance stay recorded.';
    if (!await confirmClubAction(
            context, '$action · ${c.name}?', reason, action) ||
        !present) return;
    final g = ++_generation;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await api.membership(dissolve ? 'dissolve' : 'leave');
      if (present && g == _generation) Navigator.pop(context);
    } catch (e) {
      if (present && g == _generation) {
        await _load();
        if (present) setState(() => _error = friendlyError(e));
      }
    } finally {
      if (present) setState(() => _busy = false);
    }
  }

  Future<void> _invite() async {
    final email = await _input(context,
        title: 'Invite a club member',
        label: 'RiderSync account email',
        action: 'Invite',
        limit: 254,
        email: true,
        validate: (s) =>
            RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(s.trim())
                ? null
                : 'Enter a complete email address.');
    if (email != null && present) await _write(() => api.invite(email));
  }

  Future<void> _moderate(ClubMember m, String action) async {
    final title = action == 'remove' && m.status == 'INVITED'
        ? 'Withdraw invitation'
        : _actions[action]!;
    final explanation = switch (action) {
      'transfer' => _club?.pendingOffer == true
          ? 'This replaces your previous ownership offer. You stay owner until this rider accepts, then become an organizer.'
          : 'You stay owner until this rider accepts. If they accept, you become an organizer.',
      'remove' =>
        'Their club access or invitation will end. Past ride attendance stays recorded.',
      'promote' =>
        'They can manage members, invitations and weekly ride plans.',
      'demote' =>
        'They will keep their membership and lose organizer permissions.',
      'reject' => 'They will not be admitted on this request.',
      _ => 'They will gain access to club members and the weekly schedule.'
    };
    if (await confirmClubAction(
            context, '$title for ${m.name}?', explanation, title) &&
        present) await _write(() => api.moderate(m.id, action));
  }

  @override
  Widget build(BuildContext context) {
    final c = present ? _club : null;
    return Scaffold(
        appBar: AppBar(title: Text(c?.name ?? 'Club workspace'), actions: [
          IconButton(
              tooltip: 'Refresh club',
              onPressed: _busy ? null : _load,
              icon: const Icon(Icons.refresh))
        ]),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          if (_error != null) Text(_error!),
          if ((c == null && _error == null) || _busy)
            const LinearProgressIndicator(),
          if (c != null) ...[
            Text(c.accepted
                ? 'Your role: ${clubRoles[c.role] ?? 'Member'}'
                : clubStatuses[c.status] ?? c.status),
            if (c.status == 'NONE')
              FilledButton(
                  onPressed: _busy
                      ? null
                      : () => _write(() => api.membership('request')),
                  child: const Text('Request to join')),
            if (c.status == 'REQUESTED')
              TextButton(
                  onPressed: _busy
                      ? null
                      : () => _write(() => api.membership('withdraw')),
                  child: const Text('Withdraw request')),
            if (c.status == 'INVITED') ...[
              FilledButton(
                  onPressed: _busy
                      ? null
                      : () => _write(() => api.membership('accept')),
                  child: const Text('Accept club invitation')),
              TextButton(
                  onPressed: _busy
                      ? null
                      : () => _write(() => api.membership('decline')),
                  child: const Text('Decline invitation'))
            ],
            if (c.status == 'REMOVED')
              const Text('An organizer can invite you back.'),
            if (c.accepted) ...[
              if (c.ownOffer) ...[
                const Text(
                    'You have been offered club ownership. The owner manages organizer roles and can transfer or dissolve the club.'),
                FilledButton(
                    onPressed: _busy
                        ? null
                        : () async {
                            if (await confirmClubAction(
                                    context,
                                    'Accept club ownership?',
                                    'You become the owner and the current owner becomes an organizer.',
                                    'Accept ownership') &&
                                present)
                              await _write(
                                  () => api.membership('accept-transfer'));
                          },
                    child: const Text('Accept ownership')),
                TextButton(
                    onPressed: _busy
                        ? null
                        : () =>
                            _write(() => api.membership('decline-transfer')),
                    child: const Text('Decline ownership offer')),
              ],
              if (c.pendingOffer) ...[
                Text(
                    'Ownership offer pending for ${c.members.where((m) => m.id == c.offeredTo).firstOrNull?.name ?? 'an accepted member'}. You remain the owner.'),
                TextButton(
                    onPressed: _busy
                        ? null
                        : () => _write(() => api.membership('cancel-transfer')),
                    child: const Text('Withdraw ownership offer')),
              ],
              ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.event_repeat),
                  title: const Text('Weekly ride plans'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () async {
                    await Navigator.push(
                        context,
                        MaterialPageRoute(
                            builder: (_) => ClubSeriesScreen(clubId: c.id)));
                    if (present) {
                      setState(() => _club = null);
                      _load();
                    }
                  }),
              ExpansionTile(
                title: const Text('Club tools'),
                children: [
                  for (final entry in <String, Widget Function(String)>{
                    'Ride polls': (_) => ClubPollsScreen(clubId: c.id),
                    'First ride welcome': (id) =>
                        ClubWelcomeScreen(clubId: c.id, userId: id),
                    'Club duties': (id) =>
                        ClubDutiesScreen(clubId: c.id, userId: id),
                    'Club route library': (_) => ClubRoutesScreen(clubId: c.id),
                    'Private incident reports': (id) =>
                        ClubIncidentScreen(clubId: c.id, userId: id),
                    'Renewals and expenses': (id) =>
                        ClubLedgerScreen(clubId: c.id, userId: id),
                  }.entries)
                    ListTile(
                        title: Text(entry.key),
                        onTap: _busy ? null : () => _openTool(entry.value))
                ],
              ),
              DropdownButtonFormField<String>(
                  key: ValueKey(c.frequency),
                  initialValue: clubFrequencies.containsKey(c.frequency)
                      ? c.frequency
                      : null,
                  decoration:
                      const InputDecoration(labelText: 'Club notice frequency'),
                  items: [
                    for (final e in clubFrequencies.entries)
                      DropdownMenuItem(value: e.key, child: Text(e.value))
                  ],
                  onChanged: _busy
                      ? null
                      : (v) {
                          if (v != null) _write(() => api.preference(v));
                        }),
              if (c.notices.isNotEmpty) ...[
                const SizedBox(height: 16),
                Text('Club notices',
                    style: Theme.of(context).textTheme.titleMedium),
                for (final n in c.notices)
                  ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(n.message),
                      subtitle: Text(shortDate(n.at)))
              ],
              const Divider(),
              Row(children: [
                Expanded(
                    child: Text('Club members',
                        style: Theme.of(context).textTheme.titleMedium)),
                if (c.manager)
                  TextButton(
                      onPressed: _busy ? null : _invite,
                      child: const Text('Invite rider'))
              ]),
              for (final m in c.members)
                ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(m.id == _me ? '${m.name} (you)' : m.name),
                    subtitle: Text(m.status == 'ACCEPTED'
                        ? clubRoles[m.role] ?? m.role
                        : clubStatuses[m.status] ?? m.status),
                    trailing: c.memberActions(m, _me).isEmpty
                        ? null
                        : PopupMenuButton<String>(
                            enabled: !_busy,
                            tooltip: 'Manage ${m.name}',
                            onSelected: (a) => _moderate(m, a),
                            itemBuilder: (_) => [
                                  for (final a in c.memberActions(m, _me))
                                    PopupMenuItem(
                                        value: a,
                                        child: Text(a == 'remove' &&
                                                m.status == 'INVITED'
                                            ? 'Withdraw invitation'
                                            : _actions[a]!))
                                ])),
              if (c.role != 'OWNER')
                TextButton(
                    onPressed: _busy ? null : () => _leave(c, dissolve: false),
                    child: const Text('Leave club'))
              else if (c.members.where((m) => m.status == 'ACCEPTED').length ==
                  1)
                TextButton(
                    onPressed: _busy ? null : () => _leave(c, dissolve: true),
                    child: const Text('Dissolve club'))
              else
                const Text(
                    'To leave as owner, transfer ownership to an accepted member first.'),
            ]
          ]
        ]));
  }
}
