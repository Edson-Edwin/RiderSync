import 'package:flutter/material.dart';
import '../services/rental_service.dart';
import 'app_ui.dart';

String bookingDateTime(BuildContext context, String? timestamp) {
  final date = DateTime.tryParse(timestamp ?? '')?.toLocal();
  if (date == null) return 'Time not recorded';
  final locale = MaterialLocalizations.of(context);
  final time = locale.formatTimeOfDay(TimeOfDay.fromDateTime(date),
      alwaysUse24HourFormat: MediaQuery.alwaysUse24HourFormatOf(context));
  return '${locale.formatFullDate(date)} · $time';
}

class RentalBookingSummary extends StatelessWidget {
  final Map<String, dynamic> booking;
  const RentalBookingSummary(this.booking, {super.key});

  @override
  Widget build(BuildContext context) =>
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(booking['bikeTitle'] ?? 'Motorcycle not recorded',
            style: Theme.of(context).textTheme.titleLarge),
        Text(booking['agencyName'] ?? 'Agency not recorded'),
        const SizedBox(height: 8),
        StatusPill(booking['status'] ?? 'Status unavailable'),
        const SizedBox(height: 8),
        SelectableText('Booking reference: ${booking['id']}'),
        Text('Pickup: ${bookingDateTime(context, booking['startTime'])}'),
        Text('Return: ${bookingDateTime(context, booking['endTime'])}'),
        if (booking['pickupAddress'] case final String address
            when address.isNotEmpty)
          Text(address),
        if (booking['totalAmount'] case final num amount)
          Text(
              'Reservation total: ${recordedRentalMoney(amount, booking['currency'])}'),
        if (booking['paymentStatus'] case final String status)
          Text('Recorded payment status: $status'),
        const Text('Collection, refund and payout records are unavailable.'),
      ]);
}

class CancelRentalButton extends StatefulWidget {
  final Map<String, dynamic> booking;
  final Future<void> Function() onChanged;
  const CancelRentalButton(
      {super.key, required this.booking, required this.onChanged});

  @override
  State<CancelRentalButton> createState() => _CancelRentalButtonState();
}

class _CancelRentalButtonState extends State<CancelRentalButton> {
  bool _busy = false;

  Future<void> _cancel() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final confirmed = await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
                title: const Text('Cancel this booking?'),
                content: Text(
                    'Cancel your booking for ${widget.booking['bikeTitle'] ?? 'this motorcycle'}?'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(context, false),
                      child: const Text('Keep booking')),
                  FilledButton(
                      onPressed: () => Navigator.pop(context, true),
                      child: const Text('Cancel booking')),
                ],
              ));
      if (confirmed != true || !mounted) return;
      await RentalService.cancel(widget.booking['id']);
      if (mounted) {
        showMessage(context, 'Booking cancelled.');
        await widget.onChanged();
      }
    } catch (e) {
      if (mounted) showMessage(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final canCancel = widget.booking['canCancel'] ??
        ['PENDING', 'CONFIRMED'].contains(widget.booking['status']);
    if (canCancel != true) return const SizedBox.shrink();
    return TextButton(
        onPressed: _busy ? null : _cancel,
        child: Text(_busy ? 'Cancelling…' : 'Cancel booking'));
  }
}
