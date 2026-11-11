import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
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
  bool _loading = true, _fetching = false;
  String? _error;
  int _page = 0;
  static const _pageSize = 10;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (_fetching) return;
    _fetching = true;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiClient.get('/users/me/tickets');
      if (data != null && data is! List) {
        throw Exception('Tickets could not be loaded. Please try again.');
      }
      final tickets = (data as List? ?? [])
          .map((item) => Map<String, dynamic>.from(item as Map))
          .toList();
      if (mounted) {
        setState(() {
          _tickets = tickets;
          _page = 0;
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
                    ])
                ]
              ])));
  Widget _ticket(Map<String, dynamic> ticket) {
    final status = ticket['status']?.toString().toUpperCase() ?? 'PENDING';
    final code = ticket['qr_code_hash']?.toString() ?? '';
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
                          child: StatusPill(status)),
                      const SizedBox(height: 12),
                      Text('Event ticket',
                          style: Theme.of(context).textTheme.titleLarge),
                      const SizedBox(height: 8),
                      SelectableText('Ticket ${ticket['id'] ?? ''}'),
                      if (date != null)
                        Text(
                            'Purchased ${MaterialLocalizations.of(context).formatMediumDate(date)}'),
                      if (ticket['price_paid'] != null)
                        Text('Amount paid: ${ticket['price_paid']}'),
                      if (status == 'PAID' && code.isNotEmpty) ...[
                        const SizedBox(height: 20),
                        Center(
                            child: Semantics(
                                label: 'Entry QR code',
                                child: Container(
                                    color: Colors.white,
                                    padding: const EdgeInsets.all(12),
                                    child: QrImageView(
                                        data: code,
                                        size: 180,
                                        backgroundColor: Colors.white)))),
                        const SizedBox(height: 8),
                        const Text('Scan for entry',
                            textAlign: TextAlign.center),
                      ] else ...[
                        const SizedBox(height: 16),
                        Text(status == 'PAID'
                            ? 'Entry code unavailable. Contact the event organizer.'
                            : 'This ticket is not valid for entry.'),
                      ],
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
