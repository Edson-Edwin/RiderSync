import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';
import '../services/event_rental_plan.dart';
import '../services/geocoding_service.dart';
import '../services/rental_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import '../widgets/rental_date_picker.dart';
import 'rentals_screen.dart';

class EventRentalSearchScreen extends StatefulWidget {
  final EventRentalPlan plan;
  final String? pickupName;
  const EventRentalSearchScreen(
      {super.key, required this.plan, this.pickupName});
  @override
  State<EventRentalSearchScreen> createState() =>
      _EventRentalSearchScreenState();
}

class _EventRentalSearchScreenState extends State<EventRentalSearchScreen> {
  GeocodingResult? _place;
  DateTime? _start, _end;
  String? _error;
  @override
  void initState() {
    super.initState();
    final plan = widget.plan;
    if (plan.latitude != null && plan.longitude != null) {
      _place = GeocodingResult(
          id: 'venue',
          title: plan.venue,
          subtitle: '',
          location: LatLng(plan.latitude!, plan.longitude!));
    }
    _start = plan.pickup;
    _end = plan.dropoff;
  }

  Future<void> _pick(bool pickup) async {
    final value = await pickRentalTime(context,
        pickup: pickup,
        now: DateTime.now(),
        start: _start,
        current: pickup ? _start : _end);
    if (value == null || !mounted) return;
    setState(() {
      if (pickup) {
        _start = value;
      } else {
        _end = value;
      }
      _error = null;
    });
  }

  Future<void> _placePicker() async {
    final place = await pickPlace(context, 'Choose your rental pickup area');
    if (place != null && mounted)
      setState(() {
        _place = place;
        _error = null;
      });
  }

  void _search() {
    final problem = _place == null
        ? 'Choose a pickup area.'
        : _start == null || _end == null
            ? 'Choose pickup and return times for your event trip.'
            : RentalService.periodError(_start, _end, DateTime.now());
    if (problem != null) {
      setState(() => _error = problem);
      return;
    }
    Navigator.push(
        context,
        MaterialPageRoute(
            builder: (_) => RentalsScreen(
                initialPlace: _place,
                pickupName: widget.pickupName,
                suggestedPickup: _start,
                suggestedReturn: _end)));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Rental for this event')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        if (widget.plan.eventStart != null)
          Text('Event starts ${shortDate(widget.plan.eventStart)}'),
        if (widget.plan.eventEnd != null)
          Text('Event ends ${shortDate(widget.plan.eventEnd)}'),
        const SizedBox(height: 12),
        const Text(
            'Review the pickup area and times. Suggested times allow one hour before and after the event. Times use your device’s time zone.'),
        OutlinedButton.icon(
            onPressed: _placePicker,
            icon: const Icon(Icons.place_outlined),
            label: Text(_place?.title ?? 'Choose pickup area')),
        OutlinedButton(
            onPressed: () => _pick(true),
            child: Text(_start == null
                ? 'Choose pickup time'
                : 'Pickup: ${shortDate(_start)}')),
        OutlinedButton(
            onPressed: () => _pick(false),
            child: Text(_end == null
                ? 'Choose return time'
                : 'Return: ${shortDate(_end)}')),
        if (_error != null)
          Text(_error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error)),
        const SizedBox(height: 12),
        const Text(
            'Search checks available motorcycles in the selected area for your pickup and return times.'),
        FilledButton(
            onPressed: _search, child: const Text('Search nearby motorcycles')),
      ]));
}
