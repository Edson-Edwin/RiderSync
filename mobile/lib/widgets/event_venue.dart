import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../models/map_handoff.dart';
import 'app_ui.dart';

const eventTypes = [
  'MEETUP',
  'FESTIVAL',
  'HACKATHON',
  'CHARITY',
  'DJ',
  'PARTY',
  'CONCERT',
  'OTHERS'
];

String? eventPinError(Object? lat, Object? lon) {
  if (lat is! num || !lat.isFinite || lat.abs() > 90) {
    return 'Choose a venue with a latitude from −90 to 90.';
  }
  if (lon is! num || !lon.isFinite || lon.abs() > 180) {
    return 'Choose a venue with a longitude from −180 to 180.';
  }
  return null;
}

class EventVenue extends StatelessWidget {
  final Map venue;
  const EventVenue({super.key, required this.venue});

  Uri? get mapLink {
    final lat = venue['latitude'];
    final lon = venue['longitude'];
    if (eventPinError(lat, lon) != null) return null;
    return MapHandoff.forMode('driving').pin('$lat,$lon');
  }

  @override
  Widget build(BuildContext context) {
    final link = mapLink;
    final address = [
      venue['address'],
      venue['city'],
      venue['state'],
      venue['country']
    ]
        .whereType<String>()
        .where((part) => part.trim().isNotEmpty)
        .toSet()
        .join(', ');
    return Card(
        child: Column(children: [
      ListTile(
          leading: const Icon(Icons.place_outlined),
          title: Text(venue['location_name'] ?? 'Event venue'),
          subtitle: address.isEmpty ? null : Text(address)),
      if (link != null) ...[
        const Padding(
          padding: EdgeInsets.symmetric(horizontal: 16),
          child: Text(mapsSharingNotice),
        ),
        TextButton.icon(
          icon: const Icon(Icons.map_outlined),
          label: const Text('View pin on map'),
          onPressed: () async {
            try {
              if (await launchUrl(link, mode: LaunchMode.externalApplication)) {
                return;
              }
            } catch (_) {
              // Show the coordinates if an external map is unavailable.
            }
            if (context.mounted) {
              showMessage(context,
                  'Couldn’t open the map. Coordinates: ${venue['latitude']},${venue['longitude']}');
            }
          },
        ),
      ]
    ]));
  }
}
