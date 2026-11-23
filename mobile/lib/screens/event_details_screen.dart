import 'dart:async';

import '../services/rental_service.dart';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../providers/app_providers.dart';
import '../features/auth/domain/auth_provider.dart';
import '../models/event_lifecycle.dart';
import 'edit_event_screen.dart';
import 'event_operations_screen.dart';
import 'event_rental_search_screen.dart';
import 'event_travel_screen.dart';
import '../services/event_rental_plan.dart';
import '../core/network/api_client.dart';
import '../core/errors/exceptions.dart';
import '../core/storage/secure_storage.dart';
import '../widgets/app_ui.dart';
import '../widgets/event_venue.dart';
import '../widgets/event_venue_clock.dart';
import '../widgets/event_visibility.dart';

class EventDetailsScreen extends ConsumerStatefulWidget {
  final String id;
  final DateTime Function() now;
  const EventDetailsScreen({
    super.key,
    required this.id,
    this.now = DateTime.now,
  });
  @override
  ConsumerState<EventDetailsScreen> createState() => _EventDetailsScreenState();
}

class _EventDetailsScreenState extends ConsumerState<EventDetailsScreen>
    with WidgetsBindingObserver {
  final _account = SecureStorage.sessionGeneration;
  late final StreamSubscription<int> _sessionChanges;
  late Future<Map<String, dynamic>> _future;
  Map<String, dynamic>? _event;
  Timer? _boundary;
  int _readVersion = 0;
  bool _busy = false, _reading = true;
  String? _rsvpStatus;
  bool get _current => mounted && _account == SecureStorage.sessionGeneration;
  String get _path => '/events/${Uri.encodeComponent(widget.id)}';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _sessionChanges = SecureStorage.sessionChanges.listen((generation) {
      if (generation == _account || !mounted) return;
      _boundary?.cancel();
      setState(() {
        ++_readVersion;
        _event = null;
        _rsvpStatus = null;
      });
    });
    _future = _read();
  }

  @override
  void didUpdateWidget(covariant EventDetailsScreen previous) {
    super.didUpdateWidget(previous);
    if (previous.id != widget.id) {
      _busy = false;
      _rsvpStatus = null;
      _future = _read();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!_current) return;
    if (state == AppLifecycleState.resumed &&
        !_busy &&
        !_reading &&
        ModalRoute.of(context)?.isCurrent == true) {
      _reload();
    }
  }

  @override
  void dispose() {
    _boundary?.cancel();
    unawaited(_sessionChanges.cancel());
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  Future<Map<String, dynamic>> _read() async {
    final version = ++_readVersion;
    _boundary?.cancel();
    _event = null;
    _reading = true;
    try {
      final event = Map<String, dynamic>.from(await ApiClient.get(_path));
      if (_current && version == _readVersion) {
        _event = event;
        _watchBoundary(event);
      }
      return event;
    } finally {
      if (_current && version == _readVersion) {
        setState(() => _reading = false);
      }
    }
  }

  void _reload({bool keepRsvp = false}) {
    if (!_current) return;
    setState(() {
      if (!keepRsvp) _rsvpStatus = null;
      _future = _read();
    });
  }

  void _watchBoundary(Map<String, dynamic> event) {
    _boundary?.cancel();
    final delay = EventLifecycle.fromEvent(
      event,
      now: widget.now(),
    ).recheckAfter;
    if (delay == null) return;
    _boundary = Timer(delay, () {
      if (!_current || !identical(_event, event)) return;
      setState(() {});
      _watchBoundary(event);
    });
  }

  bool _canRespond(bool remove) {
    final event = _event;
    if (event == null ||
        !ref.read(authStateProvider) ||
        event['is_paid'] == true) {
      return false;
    }
    final phase = EventLifecycle.fromEvent(event, now: widget.now()).state;
    return remove
        ? const {EventLifecycleState.upcoming, EventLifecycleState.started}
            .contains(phase)
        : phase == EventLifecycleState.upcoming &&
            event['registration_open'] != false;
  }

  Future<void> _action(String action, bool remove) async {
    if (!_current || _busy) return;
    if (action == 'rsvp' && !_canRespond(remove)) {
      setState(() {});
      return;
    }
    final id = widget.id;
    setState(() => _busy = true);
    try {
      final path = '$_path/$action';
      if (remove) {
        await ApiClient.delete(path);
        if (_current && widget.id == id && action == 'rsvp') {
          _rsvpStatus = 'CANCELLED';
        }
      } else {
        final result = await ApiClient.post(path);
        if (_current && widget.id == id && action == 'rsvp') {
          _rsvpStatus = result is Map ? result['status']?.toString() : null;
        }
      }
      if (_current && widget.id == id) {
        _reload(keepRsvp: true);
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
      if (_current && widget.id == id) {
        if (action == 'rsvp' &&
            e is ServerException &&
            const {404, 409, 422}.contains(e.statusCode)) {
          _reload();
        }
        showMessage(context, e);
      }
    } finally {
      if (_current && widget.id == id) setState(() => _busy = false);
    }
  }

  Future<void> _manage(String action, Map<String, dynamic> event) async {
    if (!_current || _busy) return;
    final id = widget.id;
    if (action == 'edit') {
      final saved = await Navigator.push<bool>(
        context,
        MaterialPageRoute(builder: (_) => EditEventScreen(event: event)),
      );
      if (saved == true && _current && widget.id == id) _reload();
      return;
    }
    final deleting = action == 'delete';
    final confirmed = await showDialog<bool>(
      context: context,
      useRootNavigator: false,
      builder: (ctx) => AlertDialog(
        title: Text(deleting ? 'Delete this event?' : 'Cancel this event?'),
        content: Text(
          deleting
              ? 'This removes the event from discovery. This action cannot be undone here.'
              : 'Riders will see that this event is cancelled and registration will close.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Keep event'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(deleting ? 'Delete event' : 'Cancel event'),
          ),
        ],
      ),
    );
    if (confirmed != true || !_current || widget.id != id) return;
    setState(() => _busy = true);
    try {
      if (deleting) {
        await ApiClient.delete(_path);
        if (_current && widget.id == id) Navigator.pop(context, true);
      } else {
        await ApiClient.patch(_path, body: {'status': 'CANCELLED'});
        if (_current && widget.id == id) _reload();
      }
    } catch (e) {
      if (_current && widget.id == id) showMessage(context, e);
    } finally {
      if (_current && widget.id == id) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          title: const Text('Event details'),
          actions: [
            IconButton(
              tooltip: 'Refresh event',
              icon: const Icon(Icons.refresh),
              onPressed: _current && !_busy && !_reading ? _reload : null,
            ),
          ],
        ),
        body: FutureBuilder<Map<String, dynamic>>(
          future: _future,
          builder: (context, snap) {
            if (!_current) {
              return const StatePanel(
                title: 'Your account changed',
                message: 'Reopen this event with the current account.',
              );
            }
            if (snap.connectionState != ConnectionState.done) {
              return const LoadingPanel();
            }
            if (snap.hasError) {
              return StatePanel(
                title: 'Event unavailable',
                message: friendlyError(snap.error!),
                onAction: _reload,
              );
            }
            final e = snap.requireData;
            final location = e['location'] as Map? ?? {};
            final visibility = EventVisibility.fromApi(e['visibility']);
            final signedIn = ref.watch(authStateProvider);
            final userId = signedIn
                ? ref.watch(userProfileProvider).valueOrNull?.id
                : null;
            final owner = userId != null &&
                userId.isNotEmpty &&
                userId == e['creator_id'];
            final closed = [
              'CANCELLED',
              'COMPLETED',
              'DELETED',
            ].contains(e['status']);
            final phase = EventLifecycle.fromEvent(
              e,
              now: widget.now(),
            ).state;
            final upcoming = phase == EventLifecycleState.upcoming;
            final canTravel = upcoming || phase == EventLifecycleState.started;
            final persistedStatus = e['rsvp_status']?.toString();
            final status = !signedIn
                ? null
                : persistedStatus?.isNotEmpty == true
                    ? persistedStatus
                    : _rsvpStatus;
            final waiting = status == 'WAITLISTED';
            final confirmed = status == 'GOING' ||
                (signedIn && status == null && e['is_joined'] == true);
            final history = eventRegistrationHistory(
              status ?? (confirmed ? 'GOING' : null),
            );
            final registered = waiting || confirmed;
            final rejected = status == 'REJECTED';
            final capacity = e['capacity'] as int?;
            final attending = e['attendee_count'] as int? ?? 0;
            final remaining = capacity == null
                ? null
                : (capacity - attending).clamp(0, capacity);
            final full = remaining == 0;
            final canWaitlist = e['waitlist_available'] != false;
            final registrationOpen =
                upcoming && e['registration_open'] != false;
            final paid = e['is_paid'] == true;
            return ListView(
              padding: const EdgeInsets.all(24),
              children: [
                Align(
                  alignment: Alignment.centerLeft,
                  child: StatusPill(e['event_type'].toString().toLowerCase()),
                ),
                const SizedBox(height: 16),
                Text(
                  e['title'],
                  style: Theme.of(context).textTheme.displaySmall,
                ),
                if (!upcoming)
                  _EventLifecycleBanner(
                    phase: phase,
                    registrationHistory: history,
                  ),
                if (visibility != null)
                  Text(
                    '${visibility.label} event · ${visibility.description}',
                  ),
                const SizedBox(height: 12),
                if (owner)
                  OutlinedButton.icon(
                    onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => EventOperationsScreen(
                          eventId: widget.id,
                          title: e['title'] ?? 'Event',
                        ),
                      ),
                    ),
                    icon: const Icon(Icons.badge_outlined),
                    label: const Text('Event operations'),
                  ),
                if (canTravel && !paid && (confirmed || (upcoming && waiting)))
                  OutlinedButton.icon(
                    onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => EventEntryPassScreen(
                          eventId: widget.id,
                          title: e['title'] ?? 'Event',
                          referenceOnly: waiting,
                        ),
                      ),
                    ),
                    icon: Icon(
                      waiting ? Icons.badge_outlined : Icons.qr_code,
                    ),
                    label: Text(
                      waiting ? 'My guest reference' : 'My entry pass',
                    ),
                  ),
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
                            value: 'edit',
                            child: Text('Edit event'),
                          ),
                        if (!closed)
                          const PopupMenuItem(
                            value: 'cancel',
                            child: Text('Cancel event'),
                          ),
                        const PopupMenuItem(
                          value: 'delete',
                          child: Text('Delete event'),
                        ),
                      ],
                      child: const Padding(
                        padding: EdgeInsets.all(12),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text('Manage event'),
                            SizedBox(width: 8),
                            Icon(Icons.more_vert),
                          ],
                        ),
                      ),
                    ),
                  ),
                if (!canTravel) const Text('Scheduled times for reference'),
                EventVenueClockView(event: e),
                const SizedBox(height: 24),
                if (canTravel) ...[
                  if (e['venue_changed_at'] != null)
                    const ListTile(
                      leading: Icon(Icons.info_outline),
                      title: Text('Venue changed'),
                      subtitle: Text(
                        'Check the updated meeting point before you leave.',
                      ),
                    ),
                  EventVenue(venue: location),
                ],
                if (signedIn)
                  OutlinedButton.icon(
                    onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => EventTravelScreen(eventId: widget.id),
                      ),
                    ),
                    icon: const Icon(Icons.event_note),
                    label: Text(canTravel
                        ? 'My event itinerary'
                        : 'View my saved itinerary'),
                  ),
                if (canTravel && signedIn)
                  OutlinedButton.icon(
                    onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => EventTravelScreen(
                          eventId: widget.id,
                          groups: true,
                        ),
                      ),
                    ),
                    icon: const Icon(Icons.groups_outlined),
                    label: const Text('Event group rides'),
                  ),
                if (canTravel)
                  OutlinedButton.icon(
                    onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => EventRentalSearchScreen(
                          plan: EventRentalPlan.fromEvent(e, widget.now()),
                          pickupName: signedIn
                              ? ref
                                  .read(userProfileProvider)
                                  .valueOrNull
                                  ?.fullName
                              : null,
                        ),
                      ),
                    ),
                    icon: const Icon(Icons.two_wheeler),
                    label: const Text('Find a rental for this event'),
                  ),
                const SizedBox(height: 24),
                Text(e['description'] ?? ''),
                const SizedBox(height: 20),
                if (upcoming)
                  Text(
                    remaining == null
                        ? '$attending attending · Unlimited capacity'
                        : '$attending attending · $remaining of $capacity places available',
                  ),
                if (upcoming) ...[
                  const SizedBox(height: 24),
                  if (paid)
                    Text(
                      'Ticket price: ${eventRecordAmount(e['ticket_price_minor'], e['currency'], e['ticket_price'])}',
                    ),
                  if (waiting)
                    const Padding(
                      padding: EdgeInsets.only(bottom: 16),
                      child: Text(
                        'You’re on the waitlist. A place is not confirmed yet.',
                      ),
                    )
                  else if (confirmed && !paid)
                    const Padding(
                      padding: EdgeInsets.only(bottom: 16),
                      child: Text('Your place is confirmed.'),
                    )
                  else if (status == 'CANCELLED')
                    const Padding(
                      padding: EdgeInsets.only(bottom: 16),
                      child: Text('Your RSVP was cancelled.'),
                    ),
                  if (rejected)
                    const Text(
                      'Your registration was declined. Contact the organizer for details.',
                    )
                  else if (paid)
                    const Text(
                      'Ticket checkout is currently unavailable. Paid refunds are also unavailable.',
                    )
                  else if (!registered && !registrationOpen)
                    const Text('Registration is closed for this event.')
                  else if (!registered && full && !canWaitlist)
                    const Text(
                      'This event is full and has no waitlist. Check back if a place opens.',
                    )
                  else if (!signedIn)
                    const Text('Sign in to RSVP for this event.')
                  else
                    FilledButton.icon(
                      onPressed:
                          _busy ? null : () => _action('rsvp', registered),
                      icon: Icon(
                        registered ? Icons.check : Icons.event_available,
                      ),
                      label: Text(
                        _busy
                            ? 'Updating…'
                            : waiting
                                ? 'Leave waitlist'
                                : confirmed
                                    ? 'Cancel my RSVP'
                                    : full
                                        ? 'Join waitlist'
                                        : 'Join event',
                      ),
                    ),
                ] else if (phase == EventLifecycleState.started &&
                    registered &&
                    !paid)
                  OutlinedButton(
                    onPressed: _busy ? null : () => _action('rsvp', true),
                    child: Text(waiting ? 'Leave waitlist' : 'Cancel my RSVP'),
                  ),
                const SizedBox(height: 12),
                if (signedIn)
                  OutlinedButton.icon(
                    onPressed: _busy
                        ? null
                        : () => _action('bookmark', e['is_bookmarked'] == true),
                    icon: Icon(
                      e['is_bookmarked'] == true
                          ? Icons.bookmark
                          : Icons.bookmark_border,
                    ),
                    label: Text(
                      e['is_bookmarked'] == true
                          ? 'Remove bookmark'
                          : 'Save for later',
                    ),
                  ),
              ],
            );
          },
        ),
      );
}

class _EventLifecycleBanner extends StatelessWidget {
  final EventLifecycleState phase;
  final String? registrationHistory;
  const _EventLifecycleBanner({
    required this.phase,
    required this.registrationHistory,
  });

  @override
  Widget build(BuildContext context) => Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Semantics(
            liveRegion: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                    switch (phase) {
                      EventLifecycleState.cancelled =>
                        'This event is cancelled.',
                      EventLifecycleState.started => 'This event has started.',
                      EventLifecycleState.ended => 'This event has ended.',
                      _ => 'This event is unavailable.',
                    },
                    style: Theme.of(context).textTheme.titleMedium),
                const Text('Registration is closed for this event.'),
                if (registrationHistory != null) Text(registrationHistory!),
              ],
            ),
          ),
        ),
      );
}
