import 'garage_maintenance_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../features/auth/domain/auth_provider.dart';
import '../core/storage/secure_storage.dart';
import '../services/api_service.dart';
import '../services/notification_service.dart';
import '../widgets/app_ui.dart';
import 'event_details_screen.dart';
import 'invitations_screen.dart';
import 'rental_booking_detail_screen.dart';
import 'ride_details_screen.dart';

class NotificationInboxScreen extends ConsumerWidget {
  const NotificationInboxScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!ref.watch(authStateProvider)) {
      return Scaffold(
          appBar: AppBar(title: const Text('Notifications')),
          body: const Center(child: Text('Sign in to view notifications.')));
    }
    return _AccountInbox(key: ValueKey(SecureStorage.sessionGeneration));
  }
}

class _AccountInbox extends StatefulWidget {
  const _AccountInbox({super.key});
  @override
  State<_AccountInbox> createState() => _InboxState();
}

class _InboxState extends State<_AccountInbox> with WidgetsBindingObserver {
  late final int _account = SecureStorage.sessionGeneration;
  bool _foreground = true;
  int _page = 0;
  late Future<({List<TripNotice> items, bool more})> _history;
  late Future<NoticePreferences> _preferences;
  Future<List<String>>? _matrix;
  bool get _current =>
      mounted && _foreground && _account == SecureStorage.sessionGeneration;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _reload();
  }

  void _reload() {
    _history = NotificationService.history(_page);
    _preferences = NotificationService.preferences();
    _matrix = null;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState value) {
    if (!mounted) return;
    setState(() {
      _foreground = value == AppLifecycleState.resumed;
      if (_current) _reload();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  void _goPage(int page) {
    setState(() {
      _page = page;
      _history = NotificationService.history(page);
    });
  }

  Future<void> _open(TripNotice notice) async {
    if (!_current || notice.target == null) return;
    try {
      final screen = switch (notice.target!) {
        NotificationTarget.motorcycle =>
          GarageMaintenanceScreen(bikeId: notice.objectId),
        NotificationTarget.event => EventDetailsScreen(id: notice.objectId),
        NotificationTarget.booking =>
          RentalBookingDetailScreen(id: notice.objectId),
        NotificationTarget.invitation =>
          InvitationsScreen(rideId: notice.objectId),
        NotificationTarget.ride =>
          RideDetailsScreen(ride: await ApiService.getRide(notice.objectId)),
      };
      if (_current)
        await Navigator.push(
            context, MaterialPageRoute(builder: (_) => screen));
    } catch (e) {
      if (_current) showMessage(context, e);
    }
  }

  Widget _historyList() => FutureBuilder<({List<TripNotice> items, bool more})>(
      future: _history,
      builder: (context, snapshot) {
        if (!_current) return const SizedBox.shrink();
        if (snapshot.connectionState != ConnectionState.done)
          return const LinearProgressIndicator();
        if (snapshot.hasError || !snapshot.hasData)
          return Column(children: [
            const Text('Your trip updates could not be loaded.'),
            TextButton(
                onPressed: () => _goPage(_page),
                child: const Text('Retry history')),
            if (_page > 0)
              TextButton(
                  onPressed: () => _goPage(_page - 1),
                  child: const Text('Previous page')),
          ]);
        final data = snapshot.requireData;
        return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (data.items.isEmpty) const Text('No updates on this page.'),
              for (final item in data.items)
                ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(item.title),
                    subtitle: Text([
                      if (item.created != null)
                        'Added ${_createdAt(item.created!)}',
                      if (item.scheduledLocal != null)
                        'Scheduled for ${item.scheduledLocal}',
                      item.delivery
                    ].join('\n')),
                    trailing: item.target == null
                        ? null
                        : const Icon(Icons.chevron_right),
                    onTap: item.target == null ? null : () => _open(item)),
              if (_page > 0 || data.more)
                Wrap(alignment: WrapAlignment.spaceBetween, children: [
                  TextButton(
                      onPressed: _page == 0 ? null : () => _goPage(_page - 1),
                      child: const Text('Previous')),
                  Text('Page ${_page + 1}'),
                  TextButton(
                      onPressed: data.more ? () => _goPage(_page + 1) : null,
                      child: const Text('Next')),
                ]),
            ]);
      });
  String _createdAt(DateTime time) {
    final local = time.toLocal(), strings = MaterialLocalizations.of(context);
    return '${strings.formatMediumDate(local)} · ${strings.formatTimeOfDay(TimeOfDay.fromDateTime(local))} ${local.timeZoneName}';
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Notifications'), actions: [
        if (_current)
          IconButton(
              tooltip: 'Refresh history',
              onPressed: () => _goPage(_page),
              icon: const Icon(Icons.refresh)),
      ]),
      body: !_current
          ? const Center(child: Text('Sign in to view notifications.'))
          : ListView(padding: const EdgeInsets.all(20), children: [
              Text('Trip updates',
                  style: Theme.of(context).textTheme.titleLarge),
              _historyList(),
              const Divider(),
              FutureBuilder<NoticePreferences>(
                  future: _preferences,
                  builder: (context, s) {
                    if (!_current) return const SizedBox.shrink();
                    if (s.connectionState != ConnectionState.done)
                      return const LinearProgressIndicator();
                    if (!s.hasData)
                      return TextButton(
                          onPressed: () => setState(() {
                                _preferences =
                                    NotificationService.preferences();
                              }),
                          child: const Text('Retry notification preferences'));
                    return _Settings(
                        value: s.requireData, current: () => _current);
                  }),
              ExpansionTile(
                  title: const Text('Which updates will I receive?'),
                  onExpansionChanged: (open) {
                    if (open && _matrix == null)
                      setState(() {
                        _matrix = NotificationService.matrix();
                      });
                  },
                  children: [
                    if (_matrix != null)
                      FutureBuilder<List<String>>(
                          future: _matrix,
                          builder: (context, s) {
                            if (!_current) return const SizedBox.shrink();
                            if (s.connectionState != ConnectionState.done)
                              return const LinearProgressIndicator();
                            if (!s.hasData)
                              return TextButton(
                                  onPressed: () => setState(() {
                                        _matrix = NotificationService.matrix();
                                      }),
                                  child: const Text('Retry update types'));
                            return Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  const Text(
                                      'These updates appear in your inbox. Operational email requires your opt-in. Upcoming reminders follow your selected lead time.'),
                                  for (final title in s.requireData)
                                    Padding(
                                        padding: const EdgeInsets.symmetric(
                                            vertical: 5),
                                        child: Text(title)),
                                ]);
                          })
                  ]),
            ]));
}

class _Settings extends StatefulWidget {
  final NoticePreferences value;
  final bool Function() current;
  const _Settings({required this.value, required this.current});
  @override
  State<_Settings> createState() => _SettingsState();
}

class _SettingsState extends State<_Settings> {
  late bool email = widget.value.email;
  late int lead = widget.value.lead;
  late final zone = TextEditingController(text: widget.value.zone);
  bool busy = false;
  String? feedback;
  @override
  void dispose() {
    zone.dispose();
    super.dispose();
  }

  Future<void> save() async {
    if (busy || !widget.current()) return;
    if (zone.text.trim().isEmpty) {
      setState(() => feedback = 'Enter a time zone such as Asia/Kolkata.');
      return;
    }
    setState(() {
      busy = true;
      feedback = null;
    });
    try {
      final prefs = await NotificationService.save(
          NoticePreferences(email, zone.text, lead));
      if (mounted && widget.current())
        setState(() {
          email = prefs.email;
          lead = prefs.lead;
          zone.text = prefs.zone;
          feedback = 'Notification preferences saved.';
        });
    } catch (e) {
      if (mounted && widget.current())
        setState(() => feedback =
            'Could not confirm your preferences. Check your time zone and connection, then retry.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) =>
      Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Notification preferences',
            style: Theme.of(context).textTheme.titleMedium),
        SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Email me operational updates'),
            subtitle: const Text(
                'Uses your verified account email. Marketing settings are separate.'),
            value: email,
            onChanged: busy ? null : (value) => setState(() => email = value)),
        TextField(
            controller: zone,
            enabled: !busy,
            maxLength: 100,
            decoration: const InputDecoration(
                labelText: 'Time zone', hintText: 'Asia/Kolkata')),
        DropdownButton<int>(
            value: lead,
            isExpanded: true,
            items: const [
              DropdownMenuItem(value: 0, child: Text('Upcoming reminders off')),
              DropdownMenuItem(value: 30, child: Text('30 minutes before')),
              DropdownMenuItem(value: 60, child: Text('1 hour before')),
              DropdownMenuItem(value: 1440, child: Text('1 day before')),
            ],
            onChanged: busy
                ? null
                : (value) {
                    if (value != null) setState(() => lead = value);
                  }),
        FilledButton(
            onPressed: busy ? null : save,
            child: const Text('Save preferences')),
        if (feedback != null)
          Semantics(liveRegion: true, child: Text(feedback!)),
      ]);
}
