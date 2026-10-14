import 'package:flutter/material.dart';
import '../core/network/api_client.dart';
import '../widgets/app_ui.dart';
import '../theme/app_theme.dart';

class EventDetailsScreen extends StatefulWidget {
  final String id;
  const EventDetailsScreen({super.key, required this.id});
  @override
  State<EventDetailsScreen> createState() => _EventDetailsScreenState();
}

class _EventDetailsScreenState extends State<EventDetailsScreen> {
  late Future<dynamic> _future = ApiClient.get('/events/${widget.id}');
  bool _busy = false;
  Future<void> _action(String action, bool remove) async {
    setState(() => _busy = true);
    try {
      final path = '/events/${widget.id}/$action';
      if (remove) {
        await ApiClient.delete(path);
      } else {
        await ApiClient.post(path);
      }
      if (mounted) {
        setState(() {
          _future = ApiClient.get('/events/${widget.id}');
        });
      }
    } catch (e) {
      if (mounted) showMessage(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('The gathering')),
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
            final closed =
                ['CANCELLED', 'COMPLETED', 'DELETED'].contains(e['status']);
            return ListView(padding: const EdgeInsets.all(24), children: [
              Align(
                  alignment: Alignment.centerLeft,
                  child: StatusPill(e['event_type'].toString().toLowerCase())),
              const SizedBox(height: 20),
              Text(e['title'], style: Theme.of(context).textTheme.displaySmall),
              const SizedBox(height: 14),
              Text(shortDate(DateTime.tryParse(e['start_at'] ?? '')),
                  style: const TextStyle(
                      color: AppTheme.primaryTeal,
                      fontWeight: FontWeight.w600)),
              const SizedBox(height: 24),
              Card(
                  child: ListTile(
                      leading: const Icon(Icons.place_outlined),
                      title: Text(location['location_name'] ?? 'Event venue'),
                      subtitle:
                          Text(location['address'] ?? location['city'] ?? ''))),
              const SizedBox(height: 24),
              Text(e['description'] ?? ''),
              const SizedBox(height: 20),
              Text(
                  '${e['attendee_count'] ?? 0} attending${e['capacity'] == null ? '' : ' · ${e['capacity']} spots'}'),
              const SizedBox(height: 24),
              if (closed)
                Text('This event is ${e['status'].toString().toLowerCase()}.')
              else
                FilledButton.icon(
                    onPressed: _busy
                        ? null
                        : () => _action('rsvp', e['is_joined'] == true),
                    icon: Icon(e['is_joined'] == true
                        ? Icons.check
                        : Icons.event_available),
                    label: Text(_busy
                        ? 'Updating…'
                        : e['is_joined'] == true
                            ? 'Cancel my RSVP'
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
