import '../ride_bike_screen.dart';
import 'package:flutter/material.dart';
import '../../models/ride_model.dart';
import '../../services/api_service.dart';
import '../../core/network/api_client.dart';
import '../../core/errors/exceptions.dart';
import '../../widgets/app_ui.dart';
import '../../theme/app_theme.dart';

class RidersTab extends StatefulWidget {
  final RideModel ride;
  final bool isMember, isOwner, canOperate;
  final String? userId;
  final int refreshVersion;
  final Future<void> Function()? onChanged;
  const RidersTab(
      {super.key,
      required this.ride,
      this.isMember = false,
      this.isOwner = false,
      this.canOperate = false,
      this.userId,
      this.refreshVersion = 0,
      this.onChanged});
  @override
  State<RidersTab> createState() => _RidersTabState();
}

String _roleLabel(String? role) => switch (role) {
      'CREATOR' || 'ORGANIZER' || 'LEADER' || 'OWNER' => 'Ride owner',
      'CO_LEADER' => 'Co-leader',
      'SWEEP' => 'Sweep',
      _ => 'Rider',
    };

typedef _Crew = ({
  List<dynamic> people,
  Map<String, dynamic>? leadership,
  String? roleError
});

class _RidersTabState extends State<RidersTab> {
  late Future<_Crew> _future = _load();
  bool _busy = false;
  String? _notice;
  String get _base => '/rides/${widget.ride.id}';

  Future<_Crew> _load() async {
    final people = await ApiService.participants(widget.ride.id);
    if (!mounted || !widget.isMember) {
      return (people: people, leadership: null, roleError: null);
    }
    try {
      final data =
          Map<String, dynamic>.from(await ApiClient.get('$_base/leadership'));
      return (people: people, leadership: data, roleError: null);
    } catch (e) {
      if (e is UnauthorizedException ||
          e is ServerException && [403, 404].contains(e.statusCode)) {
        rethrow;
      }
      return (people: people, leadership: null, roleError: friendlyError(e));
    }
  }

  @override
  void didUpdateWidget(covariant RidersTab oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.isMember != widget.isMember ||
        oldWidget.userId != widget.userId ||
        oldWidget.refreshVersion != widget.refreshVersion ||
        oldWidget.ride.id != widget.ride.id) {
      _future = _load();
    }
  }

  Future<void> _reload() async {
    if (widget.onChanged != null) {
      await widget.onChanged!();
    } else if (mounted) {
      setState(() {
        _future = _load();
      });
    }
  }

  Future<void> _write(Future<dynamic> Function() submit, String success) async {
    if (_busy || !mounted) return;
    setState(() {
      _busy = true;
      _notice = null;
    });
    try {
      await submit();
      if (mounted) showMessage(context, success);
    } catch (e) {
      if (mounted) {
        setState(() => _notice = e is ServerException && e.statusCode == 409
            ? 'Ride roles or membership changed. Review the latest crew before trying again.'
            : friendlyError(e));
      }
    } finally {
      if (mounted) await _reload();
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<bool> _confirm(String title, String body, String action) async =>
      await showDialog<bool>(
          context: context,
          builder: (ctx) =>
              AlertDialog(title: Text(title), content: Text(body), actions: [
                TextButton(
                    onPressed: () => Navigator.pop(ctx, false),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () => Navigator.pop(ctx, true),
                    child: Text(action))
              ])) ??
      false;

  Future<void> _invite() async {
    final email = await showDialog<String>(
        context: context, builder: (_) => const _InviteDialog());
    if (email != null && mounted) {
      await _write(
          () => ApiClient.post('$_base/invite', body: {'email': email}),
          'Invitation sent');
    }
  }

  Future<void> _manage(String action, Map person, int revision) async {
    final id = person['user_id'];
    final name = person['full_name'] ?? 'this rider';
    if (action == 'remove') {
      if (!await _confirm(
          'Remove this rider?',
          '$name will lose access to the ride chat and live locations. Only a new invitation from the owner restores admission.',
          'Remove rider')) {
        return;
      }
      await _write(
          () => ApiClient.delete('$_base/participants/$id'), 'Rider removed');
    } else if (action == 'approve' || action == 'decline') {
      if (action == 'decline' &&
          !await _confirm(
              'Decline $name?',
              'Their request or waitlist position will be released.',
              'Decline request')) {
        return;
      }
      await _write(
          () => ApiClient.post(
              '$_base/participants/$id/${action == 'approve' ? 'accept' : 'reject'}'),
          action == 'approve' ? 'Approval recorded' : 'Request declined');
    } else if (action == 'revoke') {
      if (!await _confirm('Revoke ${_roleLabel(person['role'])} role?',
          '$name will remain on the ride as a rider.', 'Revoke role')) {
        return;
      }
      await _write(
          () => ApiClient.post('$_base/leadership/revoke',
              body: {'user_id': id, 'revision': revision}),
          'Role revoked');
    } else {
      if (action == 'OWNER' &&
          !await _confirm(
              'Offer ownership to $name?',
              'You stay in charge until they accept. Once they accept, you become a rider and they control this ride.',
              'Offer ownership')) {
        return;
      }
      await _write(
          () => ApiClient.post('$_base/leadership/offers',
              body: {'user_id': id, 'role': action, 'revision': revision}),
          'Role offer sent');
    }
  }

  Future<void> _respond(Map offer, String action, int revision) async {
    if (action == 'accept' &&
        offer['role'] == 'OWNER' &&
        !await _confirm(
            'Take ownership of this ride?',
            'You will become responsible for the ride, its participants and its settings. The current owner becomes a rider.',
            'Accept ownership')) {
      return;
    }
    await _write(
        () => ApiClient.post('$_base/leadership/offers/${offer['id']}/$action',
            body: {'revision': revision}),
        switch (action) {
          'accept' => 'Role accepted',
          'decline' => 'Offer declined',
          _ => 'Offer cancelled'
        });
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<_Crew>(
      future: _future,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) {
          return const LoadingPanel();
        }
        if (snap.hasError) {
          return ListView(children: [
            StatePanel(
                title: 'Riders unavailable',
                message: friendlyError(snap.error!),
                onAction: _reload)
          ]);
        }
        final crew = snap.requireData;
        final state = crew.leadership;
        final revision = state?['revision'] as int?;
        final owner = widget.isOwner &&
            state?['owner_id'] == widget.userId &&
            revision != null;
        final operator = revision != null && (owner || widget.canOperate);
        final planned = ['PUBLISHED', 'PLANNED'].contains(widget.ride.status);
        final rolesOpen = planned || widget.ride.status == 'ACTIVE';
        final offers =
            (state?['offers'] as List? ?? []).whereType<Map>().toList();
        final sweepAvailable = !offers.any((o) => o['role'] == 'SWEEP') &&
            !crew.people
                .any((p) => p['role'] == 'SWEEP' && p['status'] == 'ACCEPTED');
        final handoverAvailable = !offers.any((o) => o['role'] == 'OWNER');
        final history = (state?['history'] as List? ?? []).whereType<Map>();
        final names = {
          for (final p in crew.people) p['user_id']: p['full_name']
        };
        String name(dynamic id) =>
            names[id]?.toString().trim().isNotEmpty == true
                ? names[id]
                : (id == widget.userId ? 'You' : 'Rider $id');
        return ListView(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
            children: [
              Row(children: [
                Expanded(
                    child: Text('Your riding crew',
                        style: Theme.of(context).textTheme.titleLarge)),
                IconButton(
                    tooltip: 'Refresh riders',
                    onPressed: _busy ? null : _reload,
                    icon: const Icon(Icons.refresh))
              ]),
              if ((widget.isMember || widget.isOwner) && rolesOpen)
                OutlinedButton.icon(
                    icon: const Icon(Icons.two_wheeler),
                    label: const Text('Ride motorcycles'),
                    onPressed: () => Navigator.push(
                        context,
                        MaterialPageRoute(
                            builder: (_) => RideBikeScreen(
                                    rideId: widget.ride.id,
                                    names: {
                                      for (final id in names.keys)
                                        id.toString(): name(id)
                                    })))),
              if (_notice != null)
                Semantics(liveRegion: true, child: Text(_notice!)),
              if (crew.roleError != null)
                Text('Ride roles unavailable. ${crew.roleError}'),
              if (widget.isMember)
                const ExpansionTile(
                    title: Text('Ride role permissions'),
                    children: [
                      ListTile(
                          title: Text('Ride owner'),
                          subtitle: Text(
                              'Invites and approves riders, changes the shared route, pins announcements, and starts or finishes the ride. Only the owner can remove riders, manage roles, change ride settings, delete the ride or offer ownership.')),
                      ListTile(
                          title: Text('Co-leader'),
                          subtitle: Text(
                              'Invites and approves riders, changes the shared route, pins announcements, and starts or finishes the ride.')),
                      ListTile(
                          title: Text('Sweep'),
                          subtitle: Text(
                              'Rides at the back with the same permissions as a rider.')),
                      ListTile(
                          title: Text('Rider'),
                          subtitle: Text(
                              'Uses the ride chat and live map and can respond to a role offer.'))
                    ]),
              if (operator && planned)
                OutlinedButton.icon(
                    onPressed: _busy ? null : _invite,
                    icon: const Icon(Icons.person_add_outlined),
                    label: const Text('Invite a rider')),
              for (final offer in offers)
                if (rolesOpen && (owner || offer['user_id'] == widget.userId))
                  Card(
                      child: Padding(
                          padding: const EdgeInsets.all(12),
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(offer['user_id'] == widget.userId
                                    ? 'You have a ${_roleLabel(offer['role'])} offer'
                                    : '${_roleLabel(offer['role'])} offered to ${name(offer['user_id'])}'),
                                Wrap(children: [
                                  for (final action
                                      in (offer['user_id'] == widget.userId
                                          ? ['accept', 'decline']
                                          : ['cancel']))
                                    TextButton(
                                        onPressed: _busy || revision == null
                                            ? null
                                            : () => _respond(
                                                offer, action, revision),
                                        child: Text(switch (action) {
                                          'accept' => 'Accept offer',
                                          'decline' => 'Decline offer',
                                          _ => 'Cancel offer'
                                        }))
                                ])
                              ]))),
              if (crew.people.isEmpty)
                const StatePanel(
                    title: 'The crew starts here',
                    message: 'Riders appear here once they join.'),
              for (final p in crew.people)
                Builder(builder: (context) {
                  final riderName = name(p['user_id']);
                  final role = p['role'];
                  final isRideOwner = p['user_id'] ==
                      (state?['owner_id'] ?? widget.ride.creatorId);
                  final roleName =
                      isRideOwner ? 'Ride owner' : _roleLabel(role);
                  final accepted = p['status'] == 'ACCEPTED';
                  final hasOffer =
                      offers.any((o) => o['user_id'] == p['user_id']);
                  final actions = <String, String>{
                    if (operator &&
                        planned &&
                        ['INVITED', 'REQUESTED'].contains(p['status']))
                      'approve': 'Approve rider',
                    if (operator &&
                        planned &&
                        ['REQUESTED', 'WAITLISTED'].contains(p['status']))
                      'decline': 'Decline request',
                    if (owner && !isRideOwner) ...{
                      if (rolesOpen && accepted && !hasOffer) ...{
                        if (role != 'CO_LEADER')
                          'CO_LEADER': 'Offer co-leader role',
                        if (sweepAvailable) 'SWEEP': 'Offer sweep role',
                        if (handoverAvailable) 'OWNER': 'Offer ownership'
                      },
                      if (rolesOpen &&
                          accepted &&
                          ['CO_LEADER', 'SWEEP'].contains(role))
                        'revoke': 'Revoke role',
                      if (!['REQUESTED', 'WAITLISTED'].contains(p['status']))
                        'remove': 'Remove rider'
                    }
                  };
                  return ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: CircleAvatar(
                          backgroundColor: AppTheme.lightTeal,
                          child:
                              Text(riderName.characters.first.toUpperCase())),
                      title: Text(riderName),
                      subtitle: Wrap(spacing: 6, children: [
                        StatusPill(roleName),
                        if (!accepted)
                          Text('${p['status'] ?? ''}'.toLowerCase())
                      ]),
                      trailing: actions.isEmpty
                          ? null
                          : PopupMenuButton<String>(
                              tooltip: 'Manage $riderName',
                              enabled: !_busy,
                              onSelected: (action) =>
                                  _manage(action, p, revision!),
                              itemBuilder: (_) => [
                                    for (final entry in actions.entries)
                                      PopupMenuItem(
                                          value: entry.key,
                                          child: Text(entry.value))
                                  ]));
                }),
              if (state != null)
                ExpansionTile(title: const Text('Role history'), children: [
                  if (history.isEmpty)
                    const ListTile(title: Text('No role changes yet.')),
                  for (final h in history)
                    ListTile(
                        title: Text(
                            '${_roleLabel(h['role'])} · ${(h['action'] ?? '').toString().replaceAll('_', ' ').toLowerCase()}'),
                        subtitle: Text(
                            '${h['actor_id'] == null ? 'System' : name(h['actor_id'])} → ${name(h['user_id'])}\n${shortDate(DateTime.tryParse(h['created_at'] ?? ''))}'))
                ]),
            ]);
      });
}

class _InviteDialog extends StatefulWidget {
  const _InviteDialog();
  @override
  State<_InviteDialog> createState() => _InviteDialogState();
}

class _InviteDialogState extends State<_InviteDialog> {
  final _text = TextEditingController();
  final _form = GlobalKey<FormState>();
  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
          title: const Text('Invite a rider'),
          content: Form(
              key: _form,
              child: TextFormField(
                  controller: _text,
                  keyboardType: TextInputType.emailAddress,
                  decoration:
                      const InputDecoration(labelText: 'Their email address'),
                  validator: (s) =>
                      s?.contains('@') == true ? null : 'Enter a valid email')),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('Cancel')),
            FilledButton(
                onPressed: () {
                  if (_form.currentState!.validate()) {
                    Navigator.pop(context, _text.text.trim());
                  }
                },
                child: const Text('Invite'))
          ]);
}
