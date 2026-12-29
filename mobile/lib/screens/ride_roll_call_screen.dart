import 'dart:async';

import 'package:flutter/material.dart';

import '../core/errors/exceptions.dart';
import '../core/network/api_client.dart';
import '../core/storage/secure_storage.dart';
import '../models/ride_model.dart';
import '../models/roll_call_model.dart';
import '../services/api_service.dart';
import '../widgets/app_ui.dart';

class RideRollCallScreen extends StatefulWidget {
  final RideModel ride;
  final String userId;
  const RideRollCallScreen(
      {super.key, required this.ride, required this.userId});
  @override
  State<RideRollCallScreen> createState() => _RideRollCallScreenState();
}

class _RideRollCallScreenState extends State<RideRollCallScreen>
    with WidgetsBindingObserver {
  RideRollCall? _call;
  Map<String, String> _names = {};
  String? _error, _notice;
  bool _reading = false, _writing = false, _loadingNames = false;
  Timer? _poll;
  int _generation = 0;
  int _namesGeneration = 0;
  String get _path => '/rides/${widget.ride.id}/roll-call';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    _poll = Timer.periodic(const Duration(seconds: 15), (_) {
      if (WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed &&
          ModalRoute.of(context)?.isCurrent == true) {
        _load();
      }
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load();
  }

  @override
  void didUpdateWidget(covariant RideRollCallScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.userId == oldWidget.userId &&
        widget.ride.id == oldWidget.ride.id) {
      return;
    }
    _reading = _writing = false;
    _call = null;
    _error = _notice = null;
    _clearNames();
    _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    if (_reading || _writing) return;
    final generation = ++_generation;
    setState(() => _reading = true);
    try {
      final next = RideRollCall.fromJson(await ApiClient.request('GET', _path,
          expectedGeneration: SecureStorage.sessionGeneration));
      if (!mounted || generation != _generation) return;
      _apply(next);
    } catch (e) {
      if (!mounted || generation != _generation) return;
      setState(() {
        _error = friendlyError(e);
        if (e is UnauthorizedException ||
            (e is ServerException && {403, 404}.contains(e.statusCode))) {
          _call = null;
          _clearNames();
        }
      });
    } finally {
      if (mounted && generation == _generation) {
        setState(() => _reading = false);
      }
    }
  }

  void _apply(RideRollCall next) {
    setState(() {
      _call = next;
      _error = null;
      if (!next.enabled || !next.canManage) _clearNames();
    });
    if (next.enabled &&
        next.canManage &&
        !_loadingNames &&
        next.members
            .any((m) => m.membershipActive && !_names.containsKey(m.id))) {
      _loadNames();
    }
  }

  void _clearNames() {
    _namesGeneration++;
    _names = {};
    _loadingNames = false;
  }

  Future<void> _loadNames() async {
    final generation = _namesGeneration;
    _loadingNames = true;
    try {
      final names = await ApiService.rollCallNames(widget.ride.id);
      if (mounted && generation == _namesGeneration) {
        setState(() => _names = names);
      }
    } catch (_) {
      // A missing profile must not prevent an attendance confirmation.
      if (mounted && generation == _namesGeneration) {
        setState(() => _names = {});
      }
    } finally {
      if (generation == _namesGeneration) _loadingNames = false;
    }
  }

  String _name(dynamic id) {
    if (id == widget.userId) return 'You';
    final name = _names[id];
    return name != null && name.isNotEmpty ? name : 'Rider $id';
  }

  Future<void> _act(RideRollCall viewed, String action,
      {String? userId, String? note, String? checkpoint}) async {
    if (!mounted || _writing || _error != null) return;
    final generation = ++_generation;
    setState(() {
      _reading = false;
      _writing = true;
      _notice = null;
    });
    var recover = false;
    try {
      final next = RideRollCall.fromJson(await ApiClient.request(
          'POST', '$_path/actions',
          expectedGeneration: SecureStorage.sessionGeneration,
          body: {
            'revision': viewed.revision,
            'action': action,
            if (userId != null) 'user_id': userId,
            if (note != null) 'note': note,
            if (checkpoint != null) 'checkpoint_name': checkpoint,
          }));
      if (mounted && generation == _generation) _apply(next);
    } catch (e) {
      if (!mounted || generation != _generation) return;
      recover = true;
      setState(() {
        if (e is UnauthorizedException ||
            e is ServerException && {403, 404}.contains(e.statusCode)) {
          _call = null;
          _clearNames();
        }
        _notice = e is ServerException && e.statusCode == 409
            ? 'Review the current roll call before trying again. ${e.message}'
            : (e is NetworkException
                ? 'Delivery is uncertain. Check the refreshed roll call before trying again.'
                : friendlyError(e));
      });
    } finally {
      if (mounted && generation == _generation) {
        setState(() => _writing = false);
        if (recover) await _load();
      }
    }
  }

  Future<String?> _input(
      String title, String label, String action, int limit) async {
    final key = GlobalKey<FormState>();
    var value = '';
    return showDialog<String>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: Text(title),
                content: Form(
                    key: key,
                    child: TextFormField(
                        autofocus: true,
                        maxLength: limit,
                        decoration: InputDecoration(labelText: label),
                        validator: (text) => (text ?? '').trim().isEmpty
                            ? 'Enter ${label.toLowerCase()}.'
                            : null,
                        onChanged: (text) => value = text.trim())),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () {
                        if (key.currentState!.validate()) {
                          Navigator.pop(ctx, value);
                        }
                      },
                      child: Text(action))
                ]));
  }

  Future<void> _manual(
      RideRollCall call, RollCallMember member, String action) async {
    final title = action == 'CONFIRM'
        ? 'Confirm ${_name(member.id)} at ${call.phaseLabel}'
        : 'Record intentional departure for ${_name(member.id)}';
    final note =
        await _input(title, 'How you confirmed this', 'Save confirmation', 400);
    if (note != null && mounted) {
      await _act(call, action, userId: member.id, note: note);
    }
  }

  Future<void> _checkpoint(RideRollCall call) async {
    final name = await _input(
        'Open the next checkpoint', 'Checkpoint name', 'Open checkpoint', 80);
    if (name != null && mounted) {
      await _act(call, 'OPEN_CHECKPOINT', checkpoint: name);
    }
  }

  Future<void> _confirmAction(RideRollCall call, String action, String title,
      String detail, String label) async {
    final yes = await showDialog<bool>(
        context: context,
        builder: (ctx) =>
            AlertDialog(title: Text(title), content: Text(detail), actions: [
              TextButton(
                  onPressed: () => Navigator.pop(ctx, false),
                  child: const Text('Cancel')),
              FilledButton(
                  onPressed: () => Navigator.pop(ctx, true), child: Text(label))
            ]));
    if (yes == true && mounted) await _act(call, action);
  }

  @override
  Widget build(BuildContext context) {
    final call = _call;
    final enabled = !_writing && !_reading && _error == null;
    return Scaffold(
        appBar: AppBar(title: const Text('Ride roll call'), actions: [
          IconButton(
              tooltip: 'Refresh roll call',
              onPressed: _writing || _reading ? null : _load,
              icon: const Icon(Icons.refresh))
        ]),
        body: call == null && _error == null
            ? const LoadingPanel()
            : ListView(padding: const EdgeInsets.all(20), children: [
                if (_notice != null)
                  Semantics(liveRegion: true, child: Text(_notice!)),
                if (_error != null)
                  StatePanel(
                      title: call == null
                          ? 'Roll call unavailable'
                          : 'Showing the last synced roll call',
                      message: _error!,
                      actionLabel: 'Retry',
                      onAction: _reading ? null : _load),
                if (call != null) ..._content(call, enabled),
              ]));
  }

  List<Widget> _content(RideRollCall call, bool enabled) {
    final status = call.rideStatus ?? widget.ride.status;
    final active = status == 'ACTIVE';
    final writable = enabled &&
        call.knownPhase &&
        (active || ['PLANNED', 'PUBLISHED'].contains(status));
    if (!call.enabled) {
      return [
        const Text('Roll call is off.'),
        if (call.canManage)
          FilledButton(
              onPressed: writable ? () => _act(call, 'ENABLE') : null,
              child: const Text('Enable roll call')),
      ];
    }
    final mine = call.members.where((m) => m.id == widget.userId).firstOrNull;
    final needs = call.missing;
    final previouslyConfirmed = mine != null &&
        (mine.departed ||
            mine.checkedIn ||
            call.history.any((event) =>
                event['action'] == 'CONFIRM' && event['user_id'] == mine.id));
    return [
      Text(call.phaseLabel, style: Theme.of(context).textTheme.headlineSmall),
      const Text(
          'Check in while stopped. A location update alone does not confirm arrival.'),
      if (mine != null) ...[
        const SizedBox(height: 12),
        Text('Your RSVP · ${mine.rsvpLabel}'),
        if (!mine.leftEarly &&
            !mine.finished &&
            (!previouslyConfirmed || mine.rsvp != 'GOING'))
          Wrap(spacing: 8, children: [
            for (final option in const {
              'GOING': 'Going',
              'LATE': 'Joining late',
              'NOT_GOING': 'Not going'
            }.entries)
              if (!previouslyConfirmed || option.key == 'GOING')
                ChoiceChip(
                    label: Text(option.value),
                    selected: mine.rsvp == option.key,
                    onSelected: !writable || mine.rsvp == option.key
                        ? null
                        : (_) => _act(call, 'RSVP_${option.key}'))
          ]),
        Text('Your status · ${mine.status(call.phase)}'),
        Text(_attendance(mine, call.phase)),
        if (!mine.leftEarly &&
            !mine.confirmed(call.phase) &&
            mine.rsvp != 'NOT_GOING')
          FilledButton.icon(
              icon: const Icon(Icons.check),
              onPressed: writable ? () => _act(call, 'CONFIRM') : null,
              label: Text(switch (call.phase) {
                'DEPARTURE' => 'Check in for departure',
                'FINISH' => 'Confirm my finish',
                _ => 'Check in at this stop'
              })),
        if (active &&
            mine.rsvp != 'NOT_GOING' &&
            !mine.leftEarly &&
            !mine.finished)
          TextButton(
              onPressed: writable
                  ? () => _confirmAction(
                      call,
                      'LEAVE_EARLY',
                      'Leaving this ride early?',
                      'Your crew will see that you intentionally left the ride.',
                      'Confirm departure')
                  : null,
              child: const Text('I’m leaving early')),
      ],
      if (call.canManage) ...[
        const Divider(height: 32),
        Text('${needs.length} awaiting confirmation',
            style: Theme.of(context).textTheme.titleLarge),
        if (needs.isEmpty)
          const Text('Everyone is accounted for at this stage.'),
        for (final m in [
          ...needs,
          ...call.members.where((m) => !needs.contains(m))
        ])
          _memberTile(call, m, writable, active),
        if (active && call.phase != 'FINISH') ...[
          if (needs.isNotEmpty)
            const Text(
                'Account for the outstanding riders to open the next stage.'),
          OutlinedButton(
              onPressed:
                  writable && needs.isEmpty ? () => _checkpoint(call) : null,
              child: const Text('Open next checkpoint')),
          OutlinedButton(
              onPressed: writable && needs.isEmpty
                  ? () => _confirmAction(
                      call,
                      'OPEN_FINISH',
                      'Open final check-out?',
                      'Everyone still riding will need to confirm their finish.',
                      'Open final check-out')
                  : null,
              child: const Text('Open final check-out')),
        ],
      ],
      ExpansionTile(title: const Text('Confirmation history'), children: [
        if (call.history.isEmpty)
          const ListTile(title: Text('No confirmations yet.')),
        for (final h in call.history)
          ListTile(
              title: Text(_historyLabel(h['action'])),
              subtitle: Text([
                if (h['user_id'] != null) _name(h['user_id']),
                if (h['actor_id'] != null)
                  'Recorded by ${_name(h['actor_id'])}',
                if (h['checkpoint_name'] != null)
                  h['checkpoint_name']
                else if (h['phase'] == 'DEPARTURE')
                  'Pre-departure'
                else if (h['phase'] == 'FINISH')
                  'Final check-out',
                if (h['note'] != null && h['note'] != '') h['note'],
                if (h['created_at'] != null)
                  shortDate(DateTime.tryParse(h['created_at']))
              ].join(' · '))),
      ]),
    ];
  }

  Widget _memberTile(
      RideRollCall call, RollCallMember member, bool writable, bool active) {
    final manual = member.id != widget.userId &&
        member.rsvp != 'NOT_GOING' &&
        !member.finished &&
        !member.leftEarly;
    return ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text('${_name(member.id)} · ${member.status(call.phase)}'),
        subtitle: Text([
          'RSVP: ${member.rsvpLabel}',
          if (!member.membershipActive) 'No longer a ride member',
          _attendance(member, call.phase),
          member.lastSeenLabel(DateTime.now())
        ].join(' · ')),
        trailing: manual && (!member.confirmed(call.phase) || active)
            ? PopupMenuButton<String>(
                tooltip: 'Account for ${_name(member.id)}',
                enabled: writable,
                onSelected: (action) => _manual(call, member, action),
                itemBuilder: (_) => [
                      if (!member.confirmed(call.phase))
                        const PopupMenuItem(
                            value: 'CONFIRM',
                            child: Text('Confirm attendance')),
                      if (active)
                        const PopupMenuItem(
                            value: 'LEAVE_EARLY',
                            child: Text('Record intentional departure'))
                    ])
            : null);
  }

  String _attendance(RollCallMember member, String phase) => [
        'Departure: ${member.departed ? 'confirmed' : 'unconfirmed'}',
        if (phase == 'CHECKPOINT')
          'This stop: ${member.checkedIn ? 'confirmed' : 'unconfirmed'}',
        'Finish: ${member.finished ? 'confirmed' : 'unconfirmed'}',
      ].join(' · ');

  String _historyLabel(dynamic action) => switch (action) {
        'ENABLE' => 'Roll call enabled',
        'CONFIRM' => 'Attendance confirmed',
        'LEAVE_EARLY' => 'Intentional departure',
        'OPEN_CHECKPOINT' => 'Checkpoint opened',
        'OPEN_FINISH' => 'Final check-out opened',
        'RSVP_GOING' => 'RSVP changed to going',
        'RSVP_LATE' => 'RSVP changed to joining late',
        'RSVP_NOT_GOING' => 'RSVP changed to not going',
        _ => (action ?? '').toString().replaceAll('_', ' ').toLowerCase(),
      };
}
