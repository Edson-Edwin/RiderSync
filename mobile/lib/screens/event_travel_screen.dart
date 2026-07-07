import 'dart:async';
import 'package:flutter/material.dart';
import '../core/errors/exceptions.dart';
import '../core/storage/secure_storage.dart';
import '../services/api_service.dart';
import '../services/event_trip_service.dart';
import '../services/rental_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/rental_booking_summary.dart';
import 'ride_details_screen.dart';
import 'rental_booking_detail_screen.dart';

enum _ChoiceType { ownedRide, myRide, booking }

class _Choice {
  final String id, title, details;
  const _Choice(this.id, this.title, this.details);
}

class EventTravelScreen extends StatefulWidget {
  final String eventId;
  final bool groups;
  const EventTravelScreen(
      {super.key, required this.eventId, this.groups = false});
  @override
  State<EventTravelScreen> createState() => _EventTravelScreenState();
}

class _EventTravelScreenState extends State<EventTravelScreen>
    with WidgetsBindingObserver {
  late final _api = EventTravelService(widget.eventId);
  final _account = SecureStorage.sessionGeneration;
  bool _active = true, _busy = false;
  int _version = 0;
  EventTrip? _trip;
  EventGroups? _groups;
  String? _error;
  Timer? _timer;
  bool get _present =>
      mounted && _active && _account == SecureStorage.sessionGeneration;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _read();
    _timer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (_present && !_busy && ModalRoute.of(context)?.isCurrent == true)
        _read();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    ++_version;
    if (_active) {
      _read();
    } else {
      final route = ModalRoute.of(context);
      if (route != null && route.isActive && !route.isCurrent) {
        Navigator.of(context).popUntil((r) => r == route);
      }
      setState(() {
        _trip = null;
        _groups = null;
        _busy = false;
        _error = null;
      });
    }
  }

  Future<void> _read({String? message, int? page}) async {
    if (!_present) return;
    final request = ++_version;
    try {
      final trip = widget.groups ? null : await _api.trip();
      final groups = widget.groups
          ? await _api.directory(page: page ?? _groups?.page ?? 0)
          : null;
      if (_present && request == _version)
        setState(() {
          _trip = trip;
          _groups = groups;
          _error = message;
        });
    } catch (e) {
      if (_present && request == _version)
        setState(() {
          _trip = null;
          _groups = null;
          final failure = friendlyError(e);
          _error = message == null ? failure : '$message\n$failure';
        });
    }
  }

  Future<bool> _confirm(String title, String body, String action) async =>
      await showDialog<bool>(
          context: context,
          builder: (c) =>
              AlertDialog(title: Text(title), content: Text(body), actions: [
                TextButton(
                    onPressed: () => Navigator.pop(c, false),
                    child: const Text('Back')),
                FilledButton(
                    onPressed: () => Navigator.pop(c, true),
                    child: Text(action))
              ])) ??
      false;

  Future<void> _change(Future<dynamic> Function() write) async {
    if (_busy || !_present) return;
    final req = ++_version;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final updated = await write();
      if (!_present || req != _version) return;
      setState(() {
        if (updated is EventGroups) {
          _groups = updated;
        } else {
          _trip = updated as EventTrip;
        }
      });
    } catch (e) {
      if (_present && req == _version) {
        String message = friendlyError(e);
        if (e is ServerException && e.statusCode == 409) {
          message =
              'This plan changed. Review the refreshed version before trying again.';
        } else if (e is NetworkException ||
            (e is ServerException && (e.statusCode ?? 0) >= 500)) {
          message =
              'The update could not be confirmed. Check the current status before trying again.';
        }
        await _read(message: message);
      }
    } finally {
      if (_present) setState(() => _busy = false);
    }
  }

  Future<_Choice?> _choose(_ChoiceType type) => Navigator.push<_Choice>(
      context, MaterialPageRoute(builder: (_) => _ChoicesScreen(type: type)));

  Future<void> _selectLeg(EventTrip trip, bool booking) async {
    final selection =
        await _choose(booking ? _ChoiceType.booking : _ChoiceType.myRide);
    if (selection == null || !_present) return;
    final heading = booking ? 'Link this booking?' : 'Link this ride?';
    if (!await _confirm(
            heading,
            '${selection.title}\n${selection.details}\n\nOnly your private itinerary will change.',
            'Link to my itinerary') ||
        !_present) return;
    await _change(() => _api.link(trip,
        rideId: booking ? trip.rideId : selection.id,
        bookingId: booking ? selection.id : trip.bookingId));
  }

  Future<void> _remove(EventTrip trip, bool all, bool booking) async {
    if (!await _confirm(
            all ? 'Discard this itinerary?' : 'Unlink from itinerary?',
            'Your RSVP, ride membership and rental booking will keep their current status.',
            all ? 'Discard itinerary' : 'Unlink') ||
        !_present) return;
    await _change(() => all
        ? _api.discard(trip)
        : _api.link(trip,
            rideId: booking ? trip.rideId : null,
            bookingId: booking ? null : trip.bookingId));
  }

  Future<void> _propose(EventGroups feed) async {
    final ride = await _choose(_ChoiceType.ownedRide);
    if (ride == null || !_present) return;
    final prior = feed.groups.where((g) => g['ride_id'] == ride.id).firstOrNull;
    if (prior != null && prior['state'] != 'WITHDRAWN') {
      showMessage(context, 'This ride already has a proposal.');
      return;
    }
    if (!await _confirm(
            'Propose ${ride.title}?',
            'The event organizer will review your ride title, privacy and departure. Approval shares those details with confirmed attendees.',
            'Send proposal') ||
        !_present) return;
    await _change(
        () => _api.groupAction(ride.id, 'propose', prior?['revision'] ?? 0));
  }

  Future<void> _act(
      TripData group, String action, String label, String explanation) async {
    if (!await _confirm('$label?', explanation, label) || !_present) return;
    await _change(
        () => _api.groupAction(group['ride_id'], action, group['revision']));
  }

  Future<void> _openRide(String id) async {
    try {
      final ride = await ApiService.getRide(id);
      if (!_present) return;
      await Navigator.push(context,
          MaterialPageRoute(builder: (_) => RideDetailsScreen(ride: ride)));
      if (_present) await _read();
    } catch (e) {
      if (_present) await _read(message: friendlyError(e));
    }
  }

  Widget _leg(String name, TripData? item, Map<String, String> dates,
      Map<String, String> details) {
    if (item == null)
      return ListTile(
          title: Text(name), subtitle: const Text('No link selected'));
    if (item['availability'] != 'AVAILABLE')
      return ListTile(
          title: Text(name),
          subtitle: Text(item['availability'] == 'INACCESSIBLE'
              ? 'You no longer have access to this link.'
              : 'Source unavailable. Refresh to check again.'));
    return Card(
        child: Padding(
            padding: const EdgeInsets.all(14),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name, style: Theme.of(context).textTheme.labelLarge),
              Text(item['title'] ?? name,
                  style: Theme.of(context).textTheme.titleMedium),
              if (item['status'] != null) Text('Status: ${item['status']}'),
              for (final key in details.keys)
                if (item[key] != null && item[key].toString().trim().isNotEmpty)
                  Text('${details[key]}: ${item[key]}'),
              for (final key in dates.keys)
                Text(
                    '${dates[key]}: ${item[key] == null ? 'Not recorded' : bookingDateTime(context, item[key])}'),
            ])));
  }

  List<Widget> _itinerary(EventTrip t) => [
        const Text(
            'Only you can see this itinerary. The event, ride and rental each keep their own confirmation status.'),
        _leg('Event', t.event, {'start_at': 'Starts', 'end_at': 'Ends'},
            {'venue': 'Venue', 'rsvp_status': 'Your RSVP'}),
        _leg('Ride', t.ride, {
          'scheduled_at': 'Departure',
          'estimated_return_at': 'Estimated return'
        }, {
          'meeting_point': 'Meeting point',
          'departure_mode': 'Departure mode'
        }),
        Wrap(children: [
          TextButton(
              onPressed: _busy ? null : () => _selectLeg(t, false),
              child:
                  Text(t.ride == null ? 'Link my ride' : 'Change linked ride')),
          if (t.ride != null)
            TextButton(
                onPressed: _busy ? null : () => _remove(t, false, false),
                child: const Text('Unlink ride'))
        ]),
        if (t.ride?['availability'] == 'AVAILABLE' && t.rideId != null)
          TextButton(
              onPressed: _busy ? null : () => _openRide(t.rideId!),
              child: const Text('View linked ride')),
        _leg(
            'Rental booking',
            t.rental,
            {'start_at': 'Pickup', 'end_at': 'Return'},
            {'pickup_location': 'Pickup location'}),
        Wrap(children: [
          TextButton(
              onPressed: _busy ? null : () => _selectLeg(t, true),
              child: Text(t.rental == null
                  ? 'Link my booking'
                  : 'Change linked booking')),
          if (t.rental != null)
            TextButton(
                onPressed: _busy ? null : () => _remove(t, false, true),
                child: const Text('Unlink booking'))
        ]),
        if (t.rental?['availability'] == 'AVAILABLE' && t.bookingId != null)
          TextButton(
              onPressed: _busy
                  ? null
                  : () async {
                      await Navigator.push(
                          context,
                          MaterialPageRoute(
                              builder: (_) =>
                                  RentalBookingDetailScreen(id: t.bookingId!)));
                      if (_present) await _read();
                    },
              child: const Text('View linked booking')),
        for (final check in t.checks)
          ListTile(
              leading: Icon(switch (check['level']) {
                'CONFLICT' => Icons.warning_amber,
                'CHECK' => Icons.schedule,
                _ => Icons.info_outline
              }),
              title: Text(check['message'])),
        if (!t.saved)
          FilledButton(
              onPressed: _busy
                  ? null
                  : () => _change(
                      () => _api.link(t, rideId: null, bookingId: null)),
              child: const Text('Save event to my itinerary')),
        if (t.saved && t.hasSourceChanges)
          FilledButton(
              onPressed: _busy
                  ? null
                  : () => _change(() =>
                      _api.link(t, rideId: t.rideId, bookingId: t.bookingId)),
              child: const Text('Save reviewed details')),
        if (t.saved)
          TextButton(
              onPressed: _busy ? null : () => _remove(t, true, false),
              child: const Text('Discard private itinerary')),
      ];

  List<Widget> _directory(EventGroups feed) => [
        Text(feed.attending
            ? 'Rides approved by the event organizer and each ride owner.'
            : 'Confirmed attendees can see approved rides. Ride owners can submit a proposal for organizer review.'),
        OutlinedButton(
            onPressed: _busy ? null : () => _propose(feed),
            child: const Text('Propose a ride I own')),
        if (feed.groups.isEmpty)
          const Padding(
              padding: EdgeInsets.symmetric(vertical: 16),
              child: Text('No group rides to show.')),
        for (final group in feed.groups)
          Card(
              child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(group['title'],
                            style: Theme.of(context).textTheme.titleMedium),
                        Text('${group['privacy']} · ${group['state']}'),
                        Text(group['scheduled_at'] == null
                            ? 'Departure time not recorded'
                            : bookingDateTime(context, group['scheduled_at'])),
                        if (group['my_membership'] != null)
                          Text(
                              'Your ride membership: ${group['my_membership']}'),
                        if (feed.organizer && group['state'] == 'PROPOSED')
                          TextButton(
                              onPressed: _busy
                                  ? null
                                  : () => _act(
                                      group,
                                      'approve',
                                      'Approve for attendees',
                                      'Confirmed attendees will see this ride in the event directory.'),
                              child: const Text('Approve for attendees')),
                        if ((feed.organizer || group['can_lead'] == true) &&
                            group['state'] != 'WITHDRAWN')
                          TextButton(
                              onPressed: _busy
                                  ? null
                                  : () => _act(
                                      group,
                                      'withdraw',
                                      'Withdraw from event',
                                      'This removes the listing or proposal from this event. The ride continues separately.'),
                              child: const Text('Withdraw from event')),
                        if (group['state'] == 'LISTED' &&
                            (group['privacy'] == 'PUBLIC' ||
                                group['can_lead'] == true ||
                                group['my_membership'] == 'ACCEPTED'))
                          TextButton(
                              onPressed: _busy
                                  ? null
                                  : () => _openRide(group['ride_id']),
                              child: const Text('View ride')),
                        if (feed.attending &&
                            group['state'] == 'LISTED' &&
                            group['privacy'] == 'PRIVATE' &&
                            group['can_lead'] != true &&
                            (group['my_membership'] == null ||
                                group['my_membership'] == 'NONE'))
                          TextButton(
                              onPressed: _busy
                                  ? null
                                  : () => _act(
                                      group,
                                      'request-invite',
                                      'Request an invitation',
                                      'The ride leader can review your request. A request does not reserve a place.'),
                              child: const Text('Request an invitation')),
                      ]))),
        if (feed.page > 0 || feed.hasMore)
          Wrap(children: [
            TextButton(
                onPressed: _busy || feed.page == 0
                    ? null
                    : () => _read(page: feed.page - 1),
                child: const Text('Previous groups')),
            TextButton(
                onPressed: _busy || !feed.hasMore
                    ? null
                    : () => _read(page: feed.page + 1),
                child: const Text('Next groups'))
          ]),
      ];

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title:
              Text(widget.groups ? 'Event group rides' : 'My event itinerary'),
          actions: [
            IconButton(
                tooltip: 'Refresh',
                onPressed: _busy ? null : () => _read(),
                icon: const Icon(Icons.refresh))
          ]),
      body: !_present
          ? const SizedBox.shrink()
          : ListView(padding: const EdgeInsets.all(18), children: [
              if (_error != null)
                StatePanel(
                    title: 'Check the latest information',
                    message: _error!,
                    onAction: _busy ? null : () => _read()),
              if (_busy) const LinearProgressIndicator(),
              if (_trip != null) ..._itinerary(_trip!),
              if (_groups != null) ..._directory(_groups!),
              if (_trip == null && _groups == null && _error == null)
                const LoadingPanel(),
            ]));
}

class _ChoicesScreen extends StatefulWidget {
  final _ChoiceType type;
  const _ChoicesScreen({required this.type});
  @override
  State<_ChoicesScreen> createState() => _ChoicesScreenState();
}

class _ChoicesScreenState extends State<_ChoicesScreen> {
  final _account = SecureStorage.sessionGeneration;
  List<_Choice> _items = [];
  bool _loading = true, _more = false;
  int _page = 0;
  String? _error;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool more = false}) async {
    final number = more ? _page + 1 : 0;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      List<_Choice> choices;
      bool hasMore = false;
      if (widget.type == _ChoiceType.booking) {
        final list = await RentalService.bookings();
        if (!mounted) return;
        choices = [
          for (final b in list)
            _Choice(b['id'], b['bikeTitle'] ?? 'Motorcycle booking',
                '${b['status']} · ${bookingDateTime(context, b['startTime'])} – ${bookingDateTime(context, b['endTime'])}')
        ];
      } else {
        const limit = 24;
        final profile = widget.type == _ChoiceType.ownedRide
            ? await ApiService.getProfile()
            : null;
        final list = await ApiService.listRides(
            page: number, limit: limit, view: 'mine');
        if (!mounted) return;
        hasMore = list.length == limit;
        choices = [
          for (final r in list)
            if (profile == null ||
                (r.creatorId == profile.id &&
                    (r.status == 'PLANNED' || r.status == 'PUBLISHED')))
              _Choice(r.id, r.title,
                  '${r.status} · ${r.isPrivate == true ? 'Private' : 'Public'} · ${shortDate(r.date)}')
        ];
      }
      if (mounted && _account == SecureStorage.sessionGeneration)
        setState(() {
          _items = [if (more) ..._items, ...choices];
          _page = number;
          _more = hasMore;
          _loading = false;
        });
    } catch (e) {
      if (mounted)
        setState(() {
          _items = [];
          _error = friendlyError(e);
          _more = false;
          _loading = false;
        });
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: Text(widget.type == _ChoiceType.booking
              ? 'My rental bookings'
              : widget.type == _ChoiceType.ownedRide
                  ? 'Rides I organize'
                  : 'My rides')),
      body: _account != SecureStorage.sessionGeneration
          ? const SizedBox.shrink()
          : ListView(padding: const EdgeInsets.all(16), children: [
              if (_loading) const LoadingPanel(),
              if (_error != null)
                StatePanel(
                    title: 'Couldn’t load choices',
                    message: _error!,
                    onAction: () => _load()),
              if (!_loading && _error == null && _items.isEmpty)
                const Text('No matching items on this page.'),
              for (final c in _items)
                ListTile(
                    title: Text(c.title),
                    subtitle: Text(c.details),
                    onTap: () => Navigator.pop(context, c)),
              if (_more)
                TextButton(
                    onPressed: _loading ? null : () => _load(more: true),
                    child: const Text('More rides')),
            ]));
}
