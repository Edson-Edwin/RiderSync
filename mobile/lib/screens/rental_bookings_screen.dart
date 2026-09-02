import 'package:flutter/material.dart';
import '../services/rental_service.dart';
import '../widgets/rental_booking_summary.dart';
import 'rental_booking_detail_screen.dart';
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

  Future<void> _openBooking(String id) async {
    await Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => RentalBookingDetailScreen(id: id),
        ));
    if (mounted) await _load();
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
                                        RentalBookingSummary(booking),
                                        const SizedBox(height: 12),
                                        FilledButton(
                                            onPressed: () =>
                                                _openBooking(booking['id']),
                                            child: const Text(
                                                'View booking details')),
                                        if (booking['listingId']
                                            case final String listingId)
                                          OutlinedButton(
                                              onPressed: () => Navigator.push(
                                                  context,
                                                  MaterialPageRoute(
                                                      builder: (_) =>
                                                          RentalDetailsScreen(
                                                              id: listingId,
                                                              pickupName: booking[
                                                                  'renterName']))),
                                              child: const Text(
                                                  'View motorcycle')),
                                        CancelRentalButton(
                                            booking: booking, onChanged: _load),
                                      ])))),
                ])),
      );
}
