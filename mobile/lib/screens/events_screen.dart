import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/network/api_client.dart';
import '../features/auth/domain/auth_provider.dart';
import '../services/api_service.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import '../widgets/event_venue_clock.dart';
import 'event_details_screen.dart';
import 'event_operations_screen.dart';
import 'saved_event_trips_screen.dart';
import 'create_event_screen.dart';
import 'hosted_events_screen.dart';

class EventsScreen extends ConsumerStatefulWidget {
  const EventsScreen({super.key});
  @override
  ConsumerState<EventsScreen> createState() => _EventsScreenState();
}

class _EventsScreenState extends ConsumerState<EventsScreen> {
  List<dynamic> _items = [];
  late Future<dynamic> _venueChanges;
  final _search = TextEditingController();
  final List<String> _history = [];
  String _cursor = '', _next = '';
  bool _loading = true;
  String? _error;
  Timer? _debounce;
  int _version = 0;
  @override
  void initState() {
    super.initState();
    _venueChanges = ApiClient.get('/events/venue-changes');
    _load();
  }

  @override
  void dispose() {
    _search.dispose();
    _debounce?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final version = ++_version;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final result = await ApiClient.get('/events?${ApiService.query({
            'limit': '20',
            'search': _search.text.trim(),
            'cursor': _cursor,
            'sort': 'date_asc'
          })}');
      if (mounted && version == _version) {
        setState(() {
          _items = result['data'] ?? [];
          _next = result['has_more'] == true ? result['next_cursor'] ?? '' : '';
        });
      }
    } catch (e) {
      if (mounted && version == _version) {
        setState(() => _error = friendlyError(e));
      }
    } finally {
      if (mounted && version == _version) setState(() => _loading = false);
    }
  }

  void _reloadVenueChanges() {
    setState(() {
      _venueChanges = ApiClient.get('/events/venue-changes');
    });
  }

  Future<void> _refresh() async {
    _reloadVenueChanges();
    await _load();
  }

  Future<void> _openEvent(String id) async {
    await Navigator.push(
        context, MaterialPageRoute(builder: (_) => EventDetailsScreen(id: id)));
    if (mounted) await _refresh();
  }

  Widget _venueNotices() => FutureBuilder<dynamic>(
      future: _venueChanges,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          return TextButton.icon(
            onPressed: _reloadVenueChanges,
            icon: const Icon(Icons.refresh),
            label: const Text('Retry venue change notices'),
          );
        }
        final notices = snapshot.data;
        if (notices is! List || notices.isEmpty) return const SizedBox.shrink();
        return Column(children: [
          for (final notice in notices)
            Card(
                child: ListTile(
              leading: const Icon(Icons.edit_location_alt),
              title: Text('Venue changed: ${notice['title']}'),
              subtitle: Text([notice['location_name'], notice['city']]
                  .whereType<String>()
                  .where((s) => s.isNotEmpty)
                  .join(', ')),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => _openEvent(notice['id']),
            )),
        ]);
      });

  Future<void> _create() async {
    final id = await Navigator.push<String>(
        context, MaterialPageRoute(builder: (_) => const CreateEventScreen()));
    if (id == null || !mounted) return;
    _cursor = '';
    _history.clear();
    await _openEvent(id);
  }

  @override
  Widget build(BuildContext context) => SafeArea(
      child: RefreshIndicator(
          onRefresh: _refresh,
          child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.only(bottom: 24),
              children: [
                PageHeading(
                    eyebrow: 'Community / Events',
                    title: 'Discover Events',
                    subtitle: 'Find and join amazing events near you.',
                    action: IconButton.filledTonal(
                        tooltip: 'Create an event',
                        onPressed: _create,
                        icon: const Icon(Icons.add))),
                Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 20),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (ref.watch(authStateProvider))
                            OutlinedButton.icon(
                                onPressed: () => Navigator.push(
                                    context,
                                    MaterialPageRoute(
                                        builder: (_) =>
                                            const HostedEventsScreen())),
                                icon: const Icon(Icons.event_available),
                                label: const Text('My hosted events')),
                          OutlinedButton.icon(
                              onPressed: () => Navigator.push(
                                  context,
                                  MaterialPageRoute(
                                      builder: (_) =>
                                          SavedEventTripsScreen(eventNames: {
                                            for (final item
                                                in _items.whereType<Map>())
                                              if (item['id'] is String &&
                                                  item['title'] is String &&
                                                  item['visibility'] ==
                                                      'PUBLIC')
                                                item['id']: item['title'],
                                          }))),
                              icon: const Icon(Icons.event_note),
                              label: const Text('My event trips')),
                          OutlinedButton.icon(
                              onPressed: () => Navigator.push(
                                  context,
                                  MaterialPageRoute(
                                      builder: (_) =>
                                          const EventStaffInboxScreen())),
                              icon: const Icon(Icons.badge_outlined),
                              label: const Text('My event staff')),
                          _venueNotices(),
                          TextField(
                              controller: _search,
                              decoration: const InputDecoration(
                                  hintText: 'Search events',
                                  prefixIcon: Icon(Icons.search)),
                              onChanged: (_) {
                                _debounce?.cancel();
                                _debounce = Timer(
                                    const Duration(milliseconds: 400), () {
                                  _cursor = '';
                                  _history.clear();
                                  _load();
                                });
                              }),
                          const SizedBox(height: 22),
                          if (_loading)
                            const LoadingPanel()
                          else if (_error != null)
                            StatePanel(
                                title: 'Couldn’t load events',
                                message: _error!,
                                onAction: _load)
                          else if (_items.isEmpty)
                            StatePanel(
                                icon: Icons.event_outlined,
                                title: 'Something good starts with you',
                                message:
                                    'No events found. Organize a meetup for your riding community.',
                                actionLabel: 'Create an event',
                                onAction: _create)
                          else
                            ..._items.map((e) => Padding(
                                padding: const EdgeInsets.only(bottom: 16),
                                child: Card(
                                    clipBehavior: Clip.antiAlias,
                                    child: InkWell(
                                        onTap: () => _openEvent(e['id']),
                                        child: Padding(
                                            padding: const EdgeInsets.all(18),
                                            child: Column(
                                                crossAxisAlignment:
                                                    CrossAxisAlignment.start,
                                                children: [
                                                  Wrap(
                                                      spacing: 12,
                                                      runSpacing: 8,
                                                      crossAxisAlignment:
                                                          WrapCrossAlignment
                                                              .center,
                                                      children: [
                                                        StatusPill(
                                                            (e['event_type'] ??
                                                                    'Meetup')
                                                                .toString()
                                                                .toLowerCase()),
                                                        if (e['is_joined'] ==
                                                            true)
                                                          const Icon(
                                                              Icons
                                                                  .check_circle,
                                                              color: AppTheme
                                                                  .primaryTeal,
                                                              size: 20)
                                                      ]),
                                                  const SizedBox(height: 14),
                                                  Text(e['title'] ?? '',
                                                      style: Theme.of(context)
                                                          .textTheme
                                                          .titleLarge),
                                                  const SizedBox(height: 10),
                                                  if (e['venue_start_at'] !=
                                                      null)
                                                    EventVenueClockView(
                                                        event: e)
                                                  else
                                                    Text(
                                                        '${shortDate(DateTime.tryParse(e['start_at'] ?? ''))} · Device time',
                                                        style: const TextStyle(
                                                            color: AppTheme
                                                                .primaryTeal,
                                                            fontWeight:
                                                                FontWeight.w600,
                                                            fontSize: 13)),
                                                  const SizedBox(height: 12),
                                                  Row(children: [
                                                    const Icon(
                                                        Icons.place_outlined,
                                                        size: 17,
                                                        color: AppTheme.muted),
                                                    const SizedBox(width: 6),
                                                    Expanded(
                                                        child: Text(
                                                            e['location_name'] ??
                                                                e['city'] ??
                                                                'See event details',
                                                            maxLines: 2,
                                                            style: const TextStyle(
                                                                color: AppTheme
                                                                    .muted,
                                                                fontSize: 13))),
                                                    const Icon(
                                                        Icons.arrow_outward,
                                                        size: 18)
                                                  ]),
                                                  const SizedBox(height: 12),
                                                  Text(
                                                      '${e['attendee_count'] ?? 0} people going',
                                                      style: const TextStyle(
                                                          color: AppTheme.muted,
                                                          fontSize: 12))
                                                ])))))),
                          if (_history.isNotEmpty || _next.isNotEmpty)
                            Row(
                                mainAxisAlignment:
                                    MainAxisAlignment.spaceBetween,
                                children: [
                                  OutlinedButton(
                                      onPressed: _loading || _history.isEmpty
                                          ? null
                                          : () {
                                              _cursor = _history.removeLast();
                                              _load();
                                            },
                                      child: const Text('Previous')),
                                  OutlinedButton(
                                      onPressed: _loading || _next.isEmpty
                                          ? null
                                          : () {
                                              _history.add(_cursor);
                                              _cursor = _next;
                                              _load();
                                            },
                                      child: const Text('Next'))
                                ]),
                        ])),
              ])));
}
