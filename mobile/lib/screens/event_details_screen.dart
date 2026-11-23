import '../services/rental_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../providers/app_providers.dart';
import 'edit_event_screen.dart';
import 'event_operations_screen.dart';
import 'event_rental_search_screen.dart';
import 'event_travel_screen.dart';
import '../services/event_rental_plan.dart';
import '../core/network/api_client.dart';
import '../core/errors/exceptions.dart';
import '../widgets/app_ui.dart';
import '../widgets/event_venue.dart';
import '../widgets/event_visibility.dart';
import '../theme/app_theme.dart';

class EventDetailsScreen extends ConsumerStatefulWidget {
  final String id;
  const EventDetailsScreen({super.key, required this.id});
  @override
  ConsumerState<EventDetailsScreen> createState() => _EventDetailsScreenState();
}

class _EventDetailsScreenState extends ConsumerState<EventDetailsScreen> {
  late Future<dynamic> _future = ApiClient.get('/events/${widget.id}');
  bool _busy = false;
  String? _rsvpStatus;
  Future<void> _action(String action, bool remove) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final path = '/events/${widget.id}/$action';
      if (remove) {
        await ApiClient.delete(path);
        if (action == 'rsvp') _rsvpStatus = 'CANCELLED';
      } else {
        final result = await ApiClient.post(path);
        if (action == 'rsvp') {
          _rsvpStatus = result is Map ? result['status']?.toString() : null;
        }
      }
      if (mounted) {
        setState(() {
          _future = ApiClient.get('/events/${widget.id}');
        });
        if (action == 'rsvp') {
          final message = switch (_rsvpStatus) {
            'WAITLISTED' => 'You joined the waitlist.',
            'GOING' => 'Your place is confirmed.',
            'CANCELLED' => 'RSVP cancelled.',
            _ => null,
          };
          if (message != null) showMessage(context, message);
        }
      }
    } catch (e) {
      if (mounted) {
        if (action == 'rsvp' && e is ServerException && e.statusCode == 409) {
          // Membership can change on another device, or the initial public
          // detail request may predate a renewed session. Reconcile rather
          // than leaving an already-joined rider with another Join action.
          setState(() {
            _rsvpStatus = null;
            _future = ApiClient.get('/events/${widget.id}');
          });
        }
        showMessage(context, e);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _manage(String action, Map<String, dynamic> event) async {
    if (_busy) return;
    if (action == 'edit') {
      final saved = await Navigator.push<bool>(context,
          MaterialPageRoute(builder: (_) => EditEventScreen(event: event)));
      if (saved == true && mounted) {
        setState(() {
          _future = ApiClient.get('/events/${widget.id}');
        });
      }
      return;
    }
    final deleting = action == 'delete';
    final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: Text(
                    deleting ? 'Delete this event?' : 'Cancel this event?'),
                content: Text(deleting
                    ? 'This removes the event from discovery. This action cannot be undone here.'
                    : 'Riders will see that this event is cancelled and registration will close.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Keep event')),
                  FilledButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      child: Text(deleting ? 'Delete event' : 'Cancel event')),
                ]));
    if (confirmed != true || !mounted) return;
    setState(() => _busy = true);
    try {
      if (deleting) {
        await ApiClient.delete('/events/${widget.id}');
        if (mounted) Navigator.pop(context, true);
      } else {
        await ApiClient.patch('/events/${widget.id}',
            body: {'status': 'CANCELLED'});
        if (mounted) {
          setState(() {
            _future = ApiClient.get('/events/${widget.id}');
          });
        }
      }
    } catch (e) {
      if (mounted) showMessage(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Event details'), actions: [
        IconButton(
            tooltip: 'Refresh event',
            icon: const Icon(Icons.refresh),
            onPressed: _busy
                ? null
                : () => setState(() {
                      _rsvpStatus = null;
                      _future = ApiClient.get('/events/${widget.id}');
                    })),
      ]),
      body: FutureBuilder<dynamic>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) {
              return const LoadingPanel();
            }
            if (snap.hasError) {
              return StatePanel(
                  title: 'Event unavailable',
                  message: friendlyError(snap.error!),
                  onAction: () => setState(() {
                        _future = ApiClient.get('/events/${widget.id}');
                      }));
            }
            final e = snap.data as Map<String, dynamic>;
            final location = e['location'] as Map? ?? {};
            final visibility = EventVisibility.fromApi(e['visibility']);
            final userId = ref.watch(userProfileProvider).valueOrNull?.id;
            final owner = userId != null &&
                userId.isNotEmpty &&
                userId == e['creator_id'];
            final closed =
                ['CANCELLED', 'COMPLETED', 'DELETED'].contains(e['status']);
            final start = DateTime.tryParse(e['start_at'] ?? '');
            final persistedStatus = e['rsvp_status']?.toString();
            final status = persistedStatus?.isNotEmpty == true
                ? persistedStatus
                : _rsvpStatus;
            final waiting = status == 'WAITLISTED';
            final confirmed =
                status == 'GOING' || (status == null && e['is_joined'] == true);
            final registered = waiting || confirmed;
            final rejected = status == 'REJECTED';
            final capacity = e['capacity'] as int?;
            final attending = e['attendee_count'] as int? ?? 0;
            final remaining = capacity == null
                ? null
                : (capacity - attending).clamp(0, capacity);
            final full = remaining == 0;
            final canWaitlist = e['waitlist_available'] != false;
            final registrationOpen = e['registration_open'] as bool? ??
                (e['status'] == 'PUBLISHED' &&
                    start != null &&
                    start.isAfter(DateTime.now()));
            final paid = e['is_paid'] == true;
            return ListView(padding: const EdgeInsets.all(24), children: [
              if (owner)
                OutlinedButton.icon(
                    onPressed: () => Navigator.push(
                        context,
                        MaterialPageRoute(
                            builder: (_) => EventOperationsScreen(
                                eventId: widget.id,
                                title: e['title'] ?? 'Event'))),
                    icon: const Icon(Icons.badge_outlined),
                    label: const Text('Event operations')),
              if (!closed && !paid && (confirmed || waiting))
                OutlinedButton.icon(
                    onPressed: () => Navigator.push(
                        context,
                        MaterialPageRoute(
                            builder: (_) => EventEntryPassScreen(
                                eventId: widget.id,
                                title: e['title'] ?? 'Event',
                                referenceOnly: waiting))),
                    icon: Icon(waiting ? Icons.badge_outlined : Icons.qr_code),
                    label:
                        Text(waiting ? 'My guest reference' : 'My entry pass')),
              if (owner)
                Align(
                    alignment: Alignment.centerRight,
                    child: PopupMenuButton<String>(
                        tooltip: 'Manage event',
                        enabled: !_busy,
                        onSelected: (action) => _manage(action, e),
                        itemBuilder: (_) => [
                              if (!closed)
                                const PopupMenuItem(
                                    value: 'edit', child: Text('Edit event')),
                              if (!closed)
                                const PopupMenuItem(
                                    value: 'cancel',
                                    child: Text('Cancel event')),
                              const PopupMenuItem(
                                  value: 'delete', child: Text('Delete event')),
                            ],
                        child: const Padding(
                            padding: EdgeInsets.all(12),
                            child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Text('Manage event'),
                                  SizedBox(width: 8),
                                  Icon(Icons.more_vert)
                                ])))),
              Align(
                  alignment: Alignment.centerLeft,
                  child: StatusPill(e['event_type'].toString().toLowerCase())),
              const SizedBox(height: 20),
              Text(e['title'], style: Theme.of(context).textTheme.displaySmall),
              if (visibility != null)
                Text('${visibility.label} event · ${visibility.description}'),
              const SizedBox(height: 14),
              Text(shortDate(DateTime.tryParse(e['start_at'] ?? '')),
                  style: const TextStyle(
                      color: AppTheme.primaryTeal,
                      fontWeight: FontWeight.w600)),
              const SizedBox(height: 24),
              if (e['venue_changed_at'] != null)
                const ListTile(
                    leading: Icon(Icons.info_outline),
                    title: Text('Venue changed'),
                    subtitle: Text(
                        'Check the updated meeting point before you leave.')),
              EventVenue(venue: location),
              OutlinedButton.icon(
                  onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                          builder: (_) =>
                              EventTravelScreen(eventId: widget.id))),
                  icon: const Icon(Icons.event_note),
                  label: const Text('My event itinerary')),
              if (e['status'] == 'PUBLISHED' || e['status'] == 'ONGOING')
                OutlinedButton.icon(
                    onPressed: () => Navigator.push(
                        context,
                        MaterialPageRoute(
                            builder: (_) => EventTravelScreen(
                                eventId: widget.id, groups: true))),
                    icon: const Icon(Icons.groups_outlined),
                    label: const Text('Event group rides')),
              if (!closed)
                OutlinedButton.icon(
                    onPressed: () => Navigator.push(
                        context,
                        MaterialPageRoute(
                            builder: (_) => EventRentalSearchScreen(
                                plan: EventRentalPlan.fromEvent(
                                    e, DateTime.now()),
                                pickupName: ref
                                    .read(userProfileProvider)
                                    .valueOrNull
                                    ?.fullName))),
                    icon: const Icon(Icons.two_wheeler),
                    label: const Text('Find a rental for this event')),
              const SizedBox(height: 24),
              Text(e['description'] ?? ''),
              const SizedBox(height: 20),
              Text(remaining == null
                  ? '$attending attending · Unlimited capacity'
                  : '$attending attending · $remaining of $capacity places available'),
              const SizedBox(height: 24),
              if (paid)
                Text(
                    'Ticket price: ${eventRecordAmount(e['ticket_price_minor'], e['currency'], e['ticket_price'])}'),
              if (!closed && waiting)
                const Padding(
                    padding: EdgeInsets.only(bottom: 16),
                    child: Text(
                        'You’re on the waitlist. A place is not confirmed yet.'))
              else if (!closed && confirmed && !paid)
                const Padding(
                    padding: EdgeInsets.only(bottom: 16),
                    child: Text('Your place is confirmed.'))
              else if (!closed && status == 'CANCELLED')
                const Padding(
                    padding: EdgeInsets.only(bottom: 16),
                    child: Text('Your RSVP was cancelled.')),
              if (closed)
                Text('This event is ${e['status'].toString().toLowerCase()}.')
              else if (rejected)
                const Text(
                    'Your registration was declined. Contact the organizer for details.')
              else if (paid)
                const Text(
                    'Ticket checkout is currently unavailable. Paid refunds are also unavailable.')
              else if (!registered && !registrationOpen)
                const Text('Registration is closed for this event.')
              else if (!registered && full && !canWaitlist)
                const Text(
                    'This event is full and has no waitlist. Check back if a place opens.')
              else
                FilledButton.icon(
                    onPressed: _busy ? null : () => _action('rsvp', registered),
                    icon:
                        Icon(registered ? Icons.check : Icons.event_available),
                    label: Text(_busy
                        ? 'Updating…'
                        : waiting
                            ? 'Leave waitlist'
                            : confirmed
                                ? 'Cancel my RSVP'
                                : full
                                    ? 'Join waitlist'
                                    : 'Join event')),
              const SizedBox(height: 12),
              OutlinedButton.icon(
                  onPressed: _busy
                      ? null
                      : () => _action('bookmark', e['is_bookmarked'] == true),
                  icon: Icon(e['is_bookmarked'] == true
                      ? Icons.bookmark
                      : Icons.bookmark_border),
                  label: Text(e['is_bookmarked'] == true
                      ? 'Remove bookmark'
                      : 'Save for later'))
            ]);
          }));
}
