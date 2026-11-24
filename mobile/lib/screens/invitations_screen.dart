import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../services/api_service.dart';
import '../core/network/api_client.dart';
import '../providers/app_providers.dart';
import '../widgets/app_ui.dart';
import '../models/ride_model.dart';
import 'ride_details_screen.dart';

class InvitationsScreen extends ConsumerStatefulWidget {
  final String? rideId;
  const InvitationsScreen({super.key, this.rideId});
  @override
  ConsumerState<InvitationsScreen> createState() => _InvitationsScreenState();
}

class _InvitationsScreenState extends ConsumerState<InvitationsScreen> {
  late Future<List<dynamic>> _future = ApiService.invitations();
  String? _busy;
  bool _accepting = false;

  Future<void> _refresh() async {
    final next = ApiService.invitations();
    setState(() => _future = next);
    try {
      await next;
    } catch (_) {
      // FutureBuilder displays the refresh failure and retry action.
    }
  }

  String _departure(dynamic item) {
    if (item['departure_mode'] == 'IMMEDIATE') return 'Immediate departure';
    final departure = DateTime.tryParse(item['scheduled_at']?.toString() ?? '');
    if (departure == null) return 'Departure time to be confirmed';
    final local = departure.toLocal();
    final date = MaterialLocalizations.of(context).formatFullDate(local);
    final time = TimeOfDay.fromDateTime(local).format(context);
    return 'Departure $date · $time ${local.timeZoneName}';
  }

  Future<void> _respond(dynamic item, bool accept) async {
    final id = item['ride_id'] as String;
    setState(() {
      _busy = id;
      _accepting = accept;
    });
    try {
      // A private invitation cannot expose the ride until it has been accepted.
      final membership = await ApiService.membership(id);
      final result = await ApiClient.post(
          '/rides/$id/participants/${membership['user_id']}/${accept ? 'accept' : 'reject'}');
      if (!mounted) return;
      ref.invalidate(ridesProvider);
      ref.invalidate(dashboardStatsProvider);
      setState(() {
        _future = ApiService.invitations();
      });
      final status = result is Map ? result['status'] : null;
      showMessage(
          context,
          !accept
              ? 'Invitation declined.'
              : switch (status) {
                  'WAITLISTED' => 'You joined the waitlist.',
                  'REQUESTED' =>
                    'Place requested. Waiting for organizer approval.',
                  _ => 'Invitation accepted.',
                });
      if (accept && ['REQUESTED', 'WAITLISTED'].contains(status)) {
        Navigator.push(
            context,
            MaterialPageRoute(
                builder: (_) => RideDetailsScreen(
                    admissionStatus: status as String,
                    ride: RideModel(
                        id: id,
                        title: item['ride_title'] ?? 'Ride',
                        creatorId: ''))));
      } else if (accept) {
        await _open(id);
      }
    } catch (e) {
      if (mounted) showMessage(context, e);
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _admission(dynamic item) async {
    await Navigator.push(
        context,
        MaterialPageRoute(
            builder: (_) => RideDetailsScreen(
                ride: RideModel(
                    id: item['ride_id'],
                    title: item['ride_title'] ?? 'Ride',
                    creatorId: ''))));
    if (mounted) {
      setState(() {
        _future = ApiService.invitations();
      });
    }
  }

  Future<void> _open(String id) async {
    try {
      final ride = await ApiService.getRide(id);
      if (mounted) {
        Navigator.push(context,
            MaterialPageRoute(builder: (_) => RideDetailsScreen(ride: ride)));
      }
    } catch (e) {
      if (mounted) showMessage(context, e);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Ride invitations'), actions: [
        IconButton(
            onPressed: _busy == null ? _refresh : null,
            tooltip: 'Refresh invitations',
            icon: const Icon(Icons.refresh))
      ]),
      body: FutureBuilder<List<dynamic>>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) {
              return const LoadingPanel();
            }
            if (snap.hasError) {
              return StatePanel(
                  title: 'Couldn’t load invitations',
                  message: friendlyError(snap.error!),
                  onAction: _refresh);
            }
            final items = (snap.data ?? [])
                .where((item) =>
                    widget.rideId == null || item['ride_id'] == widget.rideId)
                .toList();
            if (items.isEmpty && widget.rideId != null)
              return const StatePanel(
                  title: 'No current invitation or request for this ride',
                  message: 'Check My rides if you already joined.');
            if (items.isEmpty) {
              return const StatePanel(
                  icon: Icons.mail_outline,
                  title: 'You’re all caught up',
                  message:
                      'Invitations from your riding friends will appear here.');
            }
            return ListView.separated(
                padding: const EdgeInsets.all(24),
                itemCount: items.length,
                separatorBuilder: (_, __) => const SizedBox(height: 12),
                itemBuilder: (context, i) {
                  final item = items[i];
                  final pending =
                      ['PENDING', 'INVITED'].contains(item['status']);
                  final inviter = item['inviter_name'] is String
                      ? (item['inviter_name'] as String).trim()
                      : '';
                  final meeting = item['meeting_summary'] is String
                      ? (item['meeting_summary'] as String).trim()
                      : '';
                  final updating = _busy == item['ride_id'];
                  return Card(
                      child: Padding(
                          padding: const EdgeInsets.all(18),
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(item['ride_title'] ?? 'Ride invitation',
                                    style:
                                        Theme.of(context).textTheme.titleLarge),
                                const SizedBox(height: 8),
                                Text(switch (item['status']) {
                                  'REQUESTED' =>
                                    'Your request is awaiting organizer approval.',
                                  'WAITLISTED' => item['queue_position'] == null
                                      ? 'You are on the waitlist.'
                                      : 'Waitlist position ${item['queue_position']}',
                                  _ => inviter.isEmpty
                                      ? 'Inviter unavailable'
                                      : 'Invited by $inviter'
                                }),
                                if (['REQUESTED', 'WAITLISTED']
                                        .contains(item['status']) &&
                                    inviter.isNotEmpty)
                                  Text('Invited by $inviter'),
                                Text(_departure(item)),
                                if (meeting.isNotEmpty) Text(meeting),
                                const SizedBox(height: 16),
                                if (pending)
                                  Row(children: [
                                    Expanded(
                                        child: OutlinedButton(
                                            onPressed: _busy != null
                                                ? null
                                                : () => _respond(item, false),
                                            child: Text(updating && !_accepting
                                                ? 'Declining…'
                                                : 'Decline'))),
                                    const SizedBox(width: 12),
                                    Expanded(
                                        child: FilledButton(
                                            onPressed: _busy != null
                                                ? null
                                                : () => _respond(item, true),
                                            child: Text(updating && _accepting
                                                ? 'Accepting…'
                                                : 'Accept')))
                                  ])
                                else if (['REQUESTED', 'WAITLISTED']
                                    .contains(item['status']))
                                  OutlinedButton(
                                      onPressed: () => _admission(item),
                                      child: const Text('Manage place request'))
                                else if (item['status'] == 'ACCEPTED')
                                  OutlinedButton(
                                      onPressed: () => _open(item['ride_id']),
                                      child: const Text('View ride'))
                                else
                                  StatusPill(
                                      item['status'].toString().toLowerCase())
                              ])));
                });
          }));
}
