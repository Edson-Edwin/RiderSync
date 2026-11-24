import 'package:flutter/material.dart';

import '../models/event_venue_time.dart';

String eventClockDateTime(BuildContext context, DateTime value) {
  final locale = MaterialLocalizations.of(context);
  final time = TimeOfDay.fromDateTime(value).format(context);
  return '${locale.formatFullDate(value)} · $time';
}

String eventVenueClockLabel(
        BuildContext context, EventVenueTime venue, String zone) =>
    '${eventClockDateTime(context, venue.wallTime)} · $zone (${venue.offsetLabel})';

class EventVenueClockView extends StatelessWidget {
  final Map event;
  const EventVenueClockView({super.key, required this.event});

  Widget _row(BuildContext context, String label, DateTime? instant,
      EventVenueTime? venue, String? zone) {
    if (instant == null) return Text('$label time unavailable');
    final device = instant.toLocal();
    final local =
        '${eventClockDateTime(context, device)} ${device.timeZoneName}';
    if (venue == null || zone == null) {
      return Text('$label: $local (device time)');
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('$label: ${eventVenueClockLabel(context, venue, zone)}'),
      if (venue.differsFromDevice(device))
        Text('$label in device time: $local'),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final clock = EventVenueClock.fromEvent(event);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      _row(context, 'Start', clock.start, clock.venueStart, clock.zone),
      if (clock.end != null)
        _row(context, 'End', clock.end, clock.venueEnd, clock.zone),
      if (clock.zone == null)
        const Text('Venue time zone was not recorded.')
      else if ((clock.start != null && clock.venueStart == null) ||
          (clock.end != null && clock.venueEnd == null))
        Text('Venue time unavailable for ${clock.zone}.'),
    ]);
  }
}
