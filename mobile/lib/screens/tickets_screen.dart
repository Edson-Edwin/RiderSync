import 'package:flutter/material.dart';
import '../services/rental_service.dart';
import '../core/network/api_client.dart';
import '../widgets/app_ui.dart';
import 'event_details_screen.dart';

class TicketsScreen extends StatefulWidget {
  const TicketsScreen({super.key});
  @override
  State<TicketsScreen> createState() => _TicketsScreenState();
}

class _TicketsScreenState extends State<TicketsScreen> {
  List<Map<String, dynamic>> _tickets = [];
  bool _loading = true, _fetching = false, _hasMore = false;
  String? _error;
  int _page = 0;
  static const _pageSize = 10;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool older = false}) async {
    if (_fetching) return;
    _fetching = true;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final after = older
          ? '&after=${Uri.encodeQueryComponent(_tickets.last['id'].toString())}'
          : '';
      final data = await ApiClient.get('/users/me/tickets?limit=50$after');
      if (data != null && data is! List) {
        throw Exception('Tickets could not be loaded. Please try again.');
      }
      final tickets = (data as List? ?? [])
          .map((item) => Map<String, dynamic>.from(item as Map))
          .toList();
      if (mounted) {
        setState(() {
          _hasMore = tickets.length == 50;
          if (older) {
            final seen = _tickets.map((t) => t['id']).toSet();
            final next = tickets.where((t) => seen.add(t['id'])).toList();
            if (next.isEmpty) _hasMore = false;
            if (next.isNotEmpty) _page = _tickets.length ~/ _pageSize;
            _tickets = [..._tickets, ...next];
          } else {
            _tickets = tickets;
            _page = 0;
          }
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      _fetching = false;
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('My tickets')),
      body: RefreshIndicator(
          onRefresh: _load,
          child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(24),
              children: [
                Text('Ready for the event.',
                    style: Theme.of(context).textTheme.headlineMedium),
                const SizedBox(height: 8),
                const Text('Your saved event tickets and entry codes.'),
                const SizedBox(height: 24),
                if (_loading)
                  const LoadingPanel()
                else if (_error != null)
                  StatePanel(
                      title: 'Couldn’t load tickets',
                      message: _error!,
                      onAction: _load)
                else if (_tickets.isEmpty)
                  const StatePanel(
                      icon: Icons.confirmation_number_outlined,
                      title: 'No tickets yet',
                      message:
                          'Tickets associated with your account will appear here.')
                else ...[
                  for (final ticket
                      in _tickets.skip(_page * _pageSize).take(_pageSize))
                    _ticket(ticket),
                  if (_tickets.length > _pageSize)
                    Row(children: [
                      Expanded(
                          child: OutlinedButton(
                              onPressed: _page == 0
                                  ? null
                                  : () => setState(() => _page--),
                              child: const Text('Previous'))),
                      Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 16),
                          child: Text(
                              '${_page + 1} / ${(_tickets.length / _pageSize).ceil()}')),
                      Expanded(
                          child: OutlinedButton(
                              onPressed:
                                  (_page + 1) * _pageSize >= _tickets.length
                                      ? null
                                      : () => setState(() => _page++),
                              child: const Text('Next')))
                    ]),
                  if (_hasMore && (_page + 1) * _pageSize >= _tickets.length)
                    OutlinedButton(
                        onPressed: () => _load(older: true),
                        child: const Text('Load older tickets'))
                ]
              ])));
  Widget _ticket(Map<String, dynamic> ticket) {
    final status = ticket['status']?.toString().toUpperCase() ?? 'PENDING';
    final eventId = ticket['event_id']?.toString() ?? '';
    final date =
        DateTime.tryParse(ticket['purchase_date']?.toString() ?? '')?.toLocal();
    return Padding(
        padding: const EdgeInsets.only(bottom: 16),
        child: Card(
            child: Padding(
                padding: const EdgeInsets.all(20),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Align(
                          alignment: Alignment.centerLeft,
                          child:
                              StatusPill('Recorded ticket status · $status')),
                      const SizedBox(height: 12),
                      Text('Event ticket',
                          style: Theme.of(context).textTheme.titleLarge),
                      const SizedBox(height: 8),
                      SelectableText('Ticket ${ticket['id'] ?? ''}'),
                      if (date != null)
                        Text(
                            'Recorded ${MaterialLocalizations.of(context).formatMediumDate(date)}'),
                      Text(
                          'Recorded amount: ${eventRecordAmount(ticket['price_paid_minor'], ticket['currency'], ticket['price_paid'])}'),
                      const Text(
                          'Payment receipt, refund and paid-event entry pass unavailable.'),
                      if (eventId.isNotEmpty) ...[
                        const SizedBox(height: 16),
                        OutlinedButton.icon(
                            onPressed: () => Navigator.push(
                                context,
                                MaterialPageRoute(
                                    builder: (_) =>
                                        EventDetailsScreen(id: eventId))),
                            icon: const Icon(Icons.event_outlined),
                            label: const Text('View event')),
                      ]
                    ]))));
  }
}
