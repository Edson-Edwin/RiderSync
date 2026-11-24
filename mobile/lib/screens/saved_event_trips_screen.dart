import 'package:flutter/material.dart';
import '../core/storage/secure_storage.dart';
import '../services/event_trip_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/rental_booking_summary.dart';
import 'event_travel_screen.dart';

class SavedEventTripsScreen extends StatelessWidget {
  final Map<String, String> eventNames;
  const SavedEventTripsScreen({super.key, this.eventNames = const {}});
  @override
  Widget build(BuildContext context) =>
      _EventReferences(eventNames: eventNames);
}

class RideEventListingsScreen extends StatelessWidget {
  final String rideId;
  const RideEventListingsScreen({super.key, required this.rideId});
  @override
  Widget build(BuildContext context) => _EventReferences(rideId: rideId);
}

class _EventReferences extends StatefulWidget {
  final String? rideId;
  final Map<String, String> eventNames;
  const _EventReferences({this.rideId, this.eventNames = const {}});
  @override
  State<_EventReferences> createState() => _EventReferencesState();
}

class _EventReferencesState extends State<_EventReferences>
    with WidgetsBindingObserver {
  bool get _owner => widget.rideId != null;
  final _account = SecureStorage.sessionGeneration;
  List<TripData> _entries = [];
  bool _active = true, _busy = true, _more = false;
  int _page = 0, _version = 0;
  String? _error;
  bool get _present =>
      mounted && _active && SecureStorage.sessionGeneration == _account;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load(0);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    ++_version;
    if (_active) {
      _load(_page);
    } else {
      setState(() {
        _entries = [];
        _more = false;
        _busy = false;
      });
    }
  }

  Future<void> _load(int page) async {
    if (!_present) return;
    final current = ++_version;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final result = _owner
          ? await EventTravelService.ownerListings(widget.rideId!, page)
          : await EventTravelService.saved(page);
      if (!_present || current != _version) return;
      if (page > 0 && result.entries.isEmpty) {
        await _load(page - 1);
        return;
      }
      setState(() {
        _entries = result.entries;
        _more = result.hasMore;
        _page = page;
        _busy = false;
      });
    } catch (e) {
      if (_present && current == _version)
        setState(() {
          _error = friendlyError(e);
          _entries = [];
          _busy = false;
          _more = false;
        });
    }
  }

  Future<void> _open(String id) async {
    await Navigator.push(context,
        MaterialPageRoute(builder: (_) => EventTravelScreen(eventId: id)));
    if (_present) await _load(_page);
  }

  Future<void> _withdraw(TripData entry) async {
    if (_busy || !_present) return;
    final generation = _version;
    final proceed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: const Text('Withdraw this ride from the event?'),
                content: Text(
                    'Event ${entry['event_id']} will lose permission to list this ride. Riders already on the ride keep their places.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Keep listing')),
                  FilledButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      child: const Text('Withdraw listing'))
                ]));
    if (proceed != true || !_present || generation != _version) return;
    setState(() => _busy = true);
    String? warning;
    try {
      await EventTravelService(entry['event_id'])
          .groupAction(widget.rideId!, 'withdraw', entry['revision']);
    } catch (e) {
      warning =
          'Withdrawal could not be confirmed. Check the current listings. ${friendlyError(e)}';
    }
    if (!_present || generation != _version) return;
    await _load(_page);
    if (_present && warning != null) showMessage(context, warning);
  }

  String _label(String id) =>
      widget.eventNames[id] ??
      'Event ${id.length > 8 ? id.substring(0, 8) : id}';
  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: Text(_owner ? 'This ride’s event listings' : 'My event trips'),
          actions: [
            IconButton(
                tooltip:
                    _owner ? 'Refresh event listings' : 'Refresh saved trips',
                onPressed: _busy ? null : () => _load(_page),
                icon: const Icon(Icons.refresh))
          ]),
      body: !_present
          ? const SizedBox.shrink()
          : ListView(padding: const EdgeInsets.all(16), children: [
              if (_busy)
                const LoadingPanel()
              else if (_error != null)
                StatePanel(
                    title: _owner
                        ? 'Couldn’t load this ride’s listings'
                        : 'Couldn’t load your saved trips',
                    message: _error!,
                    onAction: () => _load(_page))
              else if (_entries.isEmpty)
                Text(_owner
                    ? 'This ride has no active event listings or proposals.'
                    : 'Open an event’s itinerary to save it here.')
              else
                for (final e in _entries)
                  if (_owner)
                    ListTile(
                        title: SelectableText('Event ${e['event_id']}'),
                        subtitle: const Text('Ride owner consent is active'),
                        trailing: IconButton(
                            icon: const Icon(Icons.remove_circle_outline),
                            tooltip: 'Withdraw listing',
                            onPressed: () => _withdraw(e)))
                  else
                    ListTile(
                        title: Text(_label(e['event_id'])),
                        subtitle: Text(
                            'Saved ${bookingDateTime(context, e['updated_at'])}'),
                        onTap: () => _open(e['event_id'])),
              if (!_busy && _error == null && (_page > 0 || _more))
                Wrap(children: [
                  TextButton(
                      onPressed: _page == 0 ? null : () => _load(_page - 1),
                      child: const Text('Previous')),
                  TextButton(
                      onPressed: !_more ? null : () => _load(_page + 1),
                      child: const Text('Next')),
                ]),
            ]));
}
