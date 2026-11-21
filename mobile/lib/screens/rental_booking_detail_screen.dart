import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../services/rental_service.dart';
import 'rental_handover_screen.dart';
import '../widgets/app_ui.dart';
import '../widgets/rental_booking_summary.dart';

class RentalBookingDetailScreen extends StatefulWidget {
  final String id;
  const RentalBookingDetailScreen({super.key, required this.id});

  @override
  State<RentalBookingDetailScreen> createState() =>
      _RentalBookingDetailScreenState();
}

class _RentalBookingDetailScreenState extends State<RentalBookingDetailScreen> {
  late Future<Map<String, dynamic>> _detail;

  @override
  void initState() {
    super.initState();
    _detail = RentalService.booking(widget.id);
  }

  Future<void> _refresh() async {
    final next = RentalService.booking(widget.id);
    setState(() {
      _detail = next;
    });
    // FutureBuilder displays the error and offers a retry.
    await next.then<void>((_) {}, onError: (_) {});
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Booking details')),
      body: FutureBuilder<Map<String, dynamic>>(
          future: _detail,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const LoadingPanel();
            }
            if (snapshot.hasError || !snapshot.hasData) {
              return StatePanel(
                  title: 'Couldn’t load booking',
                  message:
                      friendlyError(snapshot.error ?? 'Booking unavailable.'),
                  onAction: _refresh);
            }
            final booking = snapshot.requireData;
            final history = booking['statusHistory'] as List? ?? [];
            final style = Theme.of(context).textTheme.titleMedium;
            return RefreshIndicator(
                onRefresh: _refresh,
                child: ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: const EdgeInsets.all(20),
                    children: [
                      RentalBookingSummary(booking),
                      if (['CONFIRMED', 'ACTIVE', 'COMPLETED', 'CANCELLED']
                          .contains(booking['status']))
                        OutlinedButton.icon(
                          icon: const Icon(Icons.fact_check_outlined),
                          label: const Text('Pickup, return and disputes'),
                          onPressed: () => Navigator.push(
                              context,
                              MaterialPageRoute<void>(
                                  builder: (_) => RentalHandoverScreen(
                                      bookingId: widget.id))),
                        ),
                      const SizedBox(height: 20),
                      Text('Pickup details', style: style),
                      if (booking['renterName'] case final String name)
                        Text('Pickup name: $name'),
                      if (booking['pickupAddress'] == null)
                        const Text('Pickup address not recorded.'),
                      SelectableText(booking['pickupInstructions'] ??
                          'Pickup instructions not recorded.'),
                      const SizedBox(height: 12),
                      Text('Pickup contact', style: style),
                      if (booking['pickupContact'] case final String contact
                          when contact.trim().isNotEmpty)
                        _PickupContact(contact)
                      else ...[
                        const Text('Pickup contact not recorded.'),
                        SelectableText(
                            'Open Support on the RiderSync website and include booking reference ${booking['id']}.'),
                      ],
                      if (booking['historicalDetailsAvailable'] == false) ...[
                        const SizedBox(height: 12),
                        const Text(
                            'This older booking has limited records. Confirm pickup details with the provider.'),
                      ],
                      const SizedBox(height: 20),
                      Text('Rental terms', style: style),
                      if (booking['unitPrice'] is num &&
                          booking['pricingUnit'] is String)
                        Text(
                            'Booked rate: ${recordedRentalMoney(booking['unitPrice'], booking['currency'])} · ${booking['pricingUnit']}'),
                      for (final entry in [
                        ('includedMileage', 'Included mileage'),
                        ('fuelPolicy', 'Fuel policy'),
                        ('pickupHours', 'Pickup and return hours')
                      ])
                        Text(
                            '${entry.$2}: ${booking[entry.$1] ?? 'Not recorded for this booking.'}'),
                      SelectableText(booking['rentalTerms'] ??
                          'Rental terms not recorded.'),
                      const Text(
                          'You can cancel a pending or confirmed booking.'),
                      const SizedBox(height: 20),
                      Text('Status history', style: style),
                      if (history.isEmpty)
                        const Text('No status changes recorded.'),
                      for (final event in history.whereType<Map>())
                        Text(
                            '${event['status']} · ${bookingDateTime(context, event['changedAt'])}'),
                      const SizedBox(height: 16),
                      CancelRentalButton(booking: booking, onChanged: _refresh),
                    ]));
          }));
}

class _PickupContact extends StatelessWidget {
  final String contact;
  const _PickupContact(this.contact);

  @override
  Widget build(BuildContext context) {
    final value = contact.trim();
    final digits = value.replaceAll(RegExp(r'[\s().-]'), '');
    final phone = RegExp(r'^\+?[0-9]{7,15}$').hasMatch(digits);
    final email =
        RegExp(r'^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$').hasMatch(value);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      SelectableText(value),
      if (phone || email)
        OutlinedButton.icon(
            icon: Icon(phone ? Icons.phone_outlined : Icons.email_outlined),
            label: Text(phone ? 'Call pickup contact' : 'Email pickup contact'),
            onPressed: () async {
              final link = Uri(
                  scheme: phone ? 'tel' : 'mailto',
                  path: phone ? digits : value);
              try {
                if (await launchUrl(link,
                    mode: LaunchMode.externalApplication)) {
                  return;
                }
              } catch (_) {
                // The contact remains selectable when the device has no handler.
              }
              if (context.mounted) {
                showMessage(context,
                    'Copy the pickup contact to use it on another device.');
              }
            }),
    ]);
  }
}
