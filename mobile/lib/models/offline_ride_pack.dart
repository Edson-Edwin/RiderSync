import 'dart:convert';

import 'emergency_contact_model.dart';
import 'ride_briefing.dart';
import 'ride_model.dart';

class OfflineRidePack {
  final String rideId, title, description, status;
  final DateTime savedAt;
  final String? revision, departure;
  final Map<String, dynamic> briefing;
  final List<WaypointModel> stops;
  final List<EmergencyContactModel> contacts;

  OfflineRidePack._(
      this.rideId,
      this.title,
      this.description,
      this.status,
      this.savedAt,
      this.revision,
      this.departure,
      this.briefing,
      this.stops,
      this.contacts);

  factory OfflineRidePack.prepare(
      RideModel ride, List<EmergencyContactModel> contacts, DateTime now) {
    if (ride.id.isEmpty ||
        ride.waypoints.length < 2 ||
        ride.waypoints.any((stop) =>
            !stop.latitude.isFinite ||
            stop.latitude.abs() > 90 ||
            !stop.longitude.isFinite ||
            stop.longitude.abs() > 180)) {
      throw const FormatException(
          'A ride needs at least two stops with valid coordinates for offline use.');
    }
    final ordered = ride.waypoints.toList()
      ..sort((a, b) => a.order.compareTo(b.order));
    if (ordered.map((s) => s.order).toSet().length != ordered.length) {
      throw const FormatException(
          'The ride has conflicting stop numbers. Ask the organizer to check the route.');
    }
    // Only itinerary fields: never copy access codes, participant identities, live positions or provider map data.
    final stops = ordered
        .map((s) => WaypointModel(
                order: s.order,
                name: s.name,
                latitude: s.latitude,
                longitude: s.longitude,
                stopPlan: {
                  for (final k in ['kind', 'dwell_minutes', 'facilities'])
                    if (s.stopPlan[k] != null) k: s.stopPlan[k]
                }))
        .toList();
    final selected = contacts.toList()..sort((a, b) => a.id.compareTo(b.id));
    return OfflineRidePack._(
        ride.id,
        ride.title,
        ride.description ?? '',
        ride.status,
        now.toUtc(),
        ride.updatedAt,
        ride.date?.toUtc().toIso8601String(),
        {
          for (final k in [
            ...briefingChoices.keys,
            'required_gear',
            'participant_cap',
            'estimated_return_at'
          ])
            if (ride.briefing[k] != null) k: ride.briefing[k]
        },
        stops,
        selected);
  }

  Map<String, dynamic> get _plan => {
        'id': rideId,
        'title': title,
        'description': description,
        'status': status,
        'departure': departure,
        'briefing': briefing,
        'waypoints': stops.map((s) => s.toJson()).toList(),
      };
  List<Map<String, dynamic>> get _contacts => [
        for (final c in contacts)
          {'id': c.id, 'name': c.name, 'phone_number': c.phoneNumber},
      ];
  String get encoded => jsonEncode({
        'format': 1,
        ..._plan,
        'updated_at': revision,
        'saved_at': savedAt.toIso8601String(),
        'contacts': _contacts
      });
  int get bytes => utf8.encode(encoded).length;
  List<String> changesFrom(OfflineRidePack previous) => [
        if (title != previous.title ||
            description != previous.description ||
            status != previous.status ||
            departure != previous.departure)
          'Ride details',
        if (jsonEncode(_plan['waypoints']) !=
            jsonEncode(previous._plan['waypoints']))
          'Route stops',
        if (jsonEncode(briefing) != jsonEncode(previous.briefing)) 'Briefing',
        if (jsonEncode(_contacts) != jsonEncode(previous._contacts))
          'Selected contacts',
      ];

  factory OfflineRidePack.decode(String encoded) {
    final data = jsonDecode(encoded) as Map<String, dynamic>;
    if (data['format'] != 1) {
      throw const FormatException('This offline pack version is unsupported.');
    }
    return OfflineRidePack.prepare(
        RideModel.fromJson({...data, 'scheduled_at': data['departure']}),
        (data['contacts'] as List)
            .map((c) => EmergencyContactModel.fromJson(c))
            .toList(),
        DateTime.parse(data['saved_at']));
  }
}
