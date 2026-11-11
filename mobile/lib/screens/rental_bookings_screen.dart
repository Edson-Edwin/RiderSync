import 'package:flutter/material.dart';
import '../services/rental_service.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import 'rental_details_screen.dart';

class RentalBookingsScreen extends StatefulWidget {
  const RentalBookingsScreen({super.key});
  @override
  State<RentalBookingsScreen> createState() => _RentalBookingsScreenState();
}

class _RentalBookingsScreenState extends State<RentalBookingsScreen> {
  List<Map<String, dynamic>> _bookings = [];
  bool _loading = true;
  String? _error;
  final Set<String> _cancelling = {};
  int _version = 0;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final version = ++_version;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final result = await RentalService.bookings();
      if (mounted && version == _version) setState(() => _bookings = result);
    } catch (e) {
      if (mounted && version == _version) {
        setState(() => _error = friendlyError(e));
      }
    } finally {
      if (mounted && version == _version) setState(() => _loading = false);
    }
  }

  Future<void> _cancel(Map<String, dynamic> booking) async {
    final id = booking['id'].toString();
    if (_cancelling.contains(id)) return;
    final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
              title: const Text('Cancel this booking?'),
              content: const Text(
                  'This will cancel your request with the motorcycle owner.'),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('Keep booking')),
                FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    child: const Text('Cancel booking'))
              ],
            ));
    if (confirmed != true || !mounted) return;
    setState(() => _cancelling.add(id));
    try {
      await RentalService.cancel(id);
      if (mounted) {
        showMessage(context, 'Booking cancelled.');
        await _load();
      }
    } catch (e) {
      if (mounted) showMessage(context, e);
    } finally {
      if (mounted) setState(() => _cancelling.remove(id));
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('My rental bookings')),
        body: RefreshIndicator(
            onRefresh: _load,
            child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.all(20),
                children: [
                  if (_loading)
                    const LoadingPanel()
                  else if (_error != null)
                    StatePanel(
                        title: 'Couldn’t load bookings',
                        message: _error!,
                        onAction: _load)
                  else if (_bookings.isEmpty)
                    const StatePanel(
                        icon: Icons.two_wheeler,
                        title: 'Your next ride awaits',
                        message:
                            'Your rental requests will appear here after you book a motorcycle.')
                  else
                    for (final booking in _bookings)
                      Padding(
                          padding: const EdgeInsets.only(bottom: 14),
                          child: Card(
                              child: Padding(
                                  padding: const EdgeInsets.all(18),
                                  child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.stretch,
                                      children: [
                                        Align(
                                            alignment: Alignment.centerLeft,
                                            child: StatusPill(
                                                (booking['status'] ?? 'PENDING')
                                                    .toString())),
                                        const SizedBox(height: 12),
                                        Text(
                                            'Booking ${booking['id'].toString().substring(0, booking['id'].toString().length.clamp(0, 8))}',
                                            style: Theme.of(context)
                                                .textTheme
                                                .titleLarge),
                                        const SizedBox(height: 10),
                                        Text(
                                            'Pickup: ${shortDate(DateTime.tryParse('${booking['startTime']}'))}'),
                                        Text(
                                            'Return: ${shortDate(DateTime.tryParse('${booking['endTime']}'))}'),
                                        if (booking['totalAmount'] is num)
                                          Padding(
                                              padding: const EdgeInsets.only(
                                                  top: 10),
                                              child: Text(
                                                  'Total: ${rentalMoney(booking['totalAmount'])}',
                                                  style: Theme.of(context)
                                                      .textTheme
                                                      .titleMedium)),
                                        Text(
                                            'Payment: ${booking['paymentStatus'] ?? 'UNPAID'}',
                                            style: const TextStyle(
                                                color: AppTheme.muted)),
                                        const SizedBox(height: 12),
                                        OutlinedButton(
                                            onPressed: () => Navigator.push(
                                                context,
                                                MaterialPageRoute(
                                                    builder: (_) =>
                                                        RentalDetailsScreen(
                                                            id: booking[
                                                                    'listingId']
                                                                .toString()))),
                                            child:
                                                const Text('View motorcycle')),
                                        if (['PENDING', 'CONFIRMED']
                                            .contains(booking['status']))
                                          TextButton(
                                              onPressed: _cancelling.contains(
                                                      booking['id'].toString())
                                                  ? null
                                                  : () => _cancel(booking),
                                              child: Text(_cancelling.contains(
                                                      booking['id'].toString())
                                                  ? 'Cancelling…'
                                                  : 'Cancel booking')),
                                      ])))),
                ])),
      );
}
