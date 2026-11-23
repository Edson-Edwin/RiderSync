import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/storage/secure_storage.dart';
import '../features/auth/domain/auth_provider.dart';
import '../services/hosted_events_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/event_visibility.dart';
import 'create_event_screen.dart';
import 'event_details_screen.dart';

class HostedEventsScreen extends ConsumerWidget {
  const HostedEventsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final signedIn = ref.watch(authStateProvider);
    final restored = ref.watch(authReadyProvider);
    if (signedIn) return const _HostedEventsSession();
    return Scaffold(
        appBar: AppBar(title: const Text('My hosted events')),
        body: restored
            ? const StatePanel(
                icon: Icons.lock_outline,
                title: 'Sign in to see your events',
                message: 'Your hosted events are available to your account.')
            : const LoadingPanel());
  }
}

/// The hosted list, details and edit routes share one disposable account scope.
class _HostedEventsSession extends StatefulWidget {
  const _HostedEventsSession();

  @override
  State<_HostedEventsSession> createState() => _HostedEventsSessionState();
}

class _HostedEventsSessionState extends State<_HostedEventsSession> {
  final _account = SecureStorage.sessionGeneration;
  final _navigator = GlobalKey<NavigatorState>();
  late final StreamSubscription<int> _sessionChanges;

  @override
  void initState() {
    super.initState();
    _sessionChanges = SecureStorage.sessionChanges.listen((generation) {
      if (generation != _account && mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    unawaited(_sessionChanges.cancel());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_account != SecureStorage.sessionGeneration) {
      // Drop the complete private stack in this frame, without an animation
      // that could display the last detail or edit screen of the old account.
      return Scaffold(
          appBar: AppBar(title: const Text('My hosted events')),
          body: const StatePanel(
              title: 'Your account changed',
              message: 'Open My hosted events again for this account.'));
    }
    return NavigatorPopHandler<Object?>(
        onPopWithResult: (_) {
          if (_navigator.currentState?.canPop() == true) {
            _navigator.currentState!.pop();
          }
        },
        child: Navigator(
            key: _navigator,
            onGenerateRoute: (_) => MaterialPageRoute<void>(
                builder: (_) => _HostedEventsList(
                    onExit: () => Navigator.of(context).pop()))));
  }
}

class _HostedEventsList extends StatefulWidget {
  final VoidCallback onExit;
  const _HostedEventsList({required this.onExit});

  @override
  State<_HostedEventsList> createState() => _HostedEventsState();
}

class _HostedEventsState extends State<_HostedEventsList> {
  final _account = SecureStorage.sessionGeneration;
  bool get _current => mounted && _account == SecureStorage.sessionGeneration;
  HostedEventPage? _page;
  int _offset = 0, _requestVersion = 0;
  bool _loading = true, _opening = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load({int? pageOffset}) async {
    if (!_current) return;
    final request = ++_requestVersion;
    final offset = pageOffset ?? _offset;
    setState(() {
      _offset = offset;
      _loading = true;
      _error = null;
    });
    try {
      final page = await HostedEventsService.page(offset);
      if (!_current || request != _requestVersion) return;
      if (page.events.isEmpty && offset > 0) {
        await _load(pageOffset: 0);
        return;
      }
      setState(() => _page = page);
    } catch (e) {
      if (_current && request == _requestVersion) {
        setState(() {
          _page = null;
          _error = friendlyError(e);
        });
      }
    } finally {
      if (_current && request == _requestVersion) {
        setState(() => _loading = false);
      }
    }
  }

  Future<void> _open({String? id}) async {
    if (!_current || _opening) return;
    _opening = true;
    try {
      final selected = id ??
          await Navigator.push<String>(
              context,
              MaterialPageRoute(
                  builder: (_) => const CreateEventScreen()));
      if (!_current) return;
      if (selected != null) {
        await Navigator.push<bool>(
            context,
            MaterialPageRoute(
                builder: (_) => EventDetailsScreen(id: selected)));
      }
      if (_current) await _load(pageOffset: id == null ? 0 : null);
    } finally {
      _opening = false;
    }
  }

  String _time(DateTime? stamp) {
    if (stamp == null) return 'Date to be decided';
    final local = stamp.toLocal();
    final material = MaterialLocalizations.of(context);
    final time = TimeOfDay.fromDateTime(local).format(context);
    return '${material.formatFullDate(local)} · $time ${local.timeZoneName}';
  }

  String _status(String status) => switch (status) {
        'DRAFT' => 'Draft',
        'PUBLISHED' => 'Published',
        'ONGOING' => 'Ongoing',
        'COMPLETED' => 'Completed',
        'CANCELLED' => 'Cancelled',
        _ => 'Status unavailable',
      };

  @override
  Widget build(BuildContext context) {
    final page = _page;
    return Scaffold(
        appBar: AppBar(
            title: const Text('My hosted events'),
            leading: BackButton(onPressed: widget.onExit),
            actions: [
              IconButton(
                  onPressed: !_current || _loading ? null : _load,
                  tooltip: 'Refresh hosted events',
                  icon: const Icon(Icons.refresh)),
            ]),
        body: !_current
            ? const SizedBox.shrink()
            : _loading
                ? const Semantics(
                    liveRegion: true,
                    label: 'Loading hosted events',
                    child: LoadingPanel())
                : _error != null
                    ? StatePanel(
                        icon: Icons.event_busy_outlined,
                        title: 'Couldn’t load hosted events',
                        message: _error!,
                        onAction: _load)
                    : RefreshIndicator(
                        onRefresh: _load,
                        child: ListView(
                          physics: const AlwaysScrollableScrollPhysics(),
                          padding: const EdgeInsets.all(20),
                          children: [
                            if (page == null || page.events.isEmpty)
                              StatePanel(
                                  icon: Icons.event_outlined,
                                  title: 'You haven’t hosted any events yet',
                                  message:
                                      'Events you organize will appear here.',
                                  actionLabel: 'Create an event',
                                  onAction: _open)
                            else ...[
                              for (final event in page.events)
                                Card(
                                    key: ValueKey(event.id),
                                    child: ListTile(
                                        title: Text(event.title),
                                        subtitle: Text([
                                          '${EventVisibility.fromApi(event.visibility)?.label ?? 'Audience unavailable'} · ${_status(event.status)}',
                                          _time(event.start),
                                          if (event.place.isNotEmpty)
                                            event.place,
                                        ].join('\n')),
                                        trailing: const Icon(Icons.chevron_right),
                                        onTap: () => _open(id: event.id))),
                              if (_offset > 0 || page.hasMore)
                                Wrap(
                                    spacing: 12,
                                    crossAxisAlignment: WrapCrossAlignment.center,
                                    children: [
                                      OutlinedButton(
                                          onPressed: _offset == 0
                                              ? null
                                              : () => _load(
                                                  pageOffset: _offset -
                                                      HostedEventsService.pageSize),
                                          child: const Text('Previous')),
                                      Semantics(
                                          liveRegion: true,
                                          child: Text(
                                              'Page ${_offset ~/ HostedEventsService.pageSize + 1}')),
                                      OutlinedButton(
                                          onPressed: page.hasMore
                                              ? () => _load(
                                                  pageOffset: _offset +
                                                      HostedEventsService.pageSize)
                                              : null,
                                          child: const Text('Next')),
                                    ])
                            ],
                          ],
                        )));
  }
}
