import '../core/network/api_client.dart';

typedef TripData = Map<String, dynamic>;

class EventTrip {
  final int revision;
  final bool saved;
  final TripData event;
  final TripData? ride, rental;
  final List<TripData> checks;
  EventTrip.fromJson(Map raw)
      : revision = raw['revision'] as int,
        saved = raw['saved'] == true,
        event = _leg(raw['event'])!,
        ride = _leg(raw['ride']),
        rental = _leg(raw['rental']),
        checks = (raw['checks'] as List? ?? [])
            .whereType<Map>()
            .map((c) => TripData.from(c))
            .toList();

  String? get rideId => ride?['id'] as String?;
  String? get bookingId => rental?['id'] as String?;

  bool get hasSourceChanges => checks.any((check) => const {
        'EVENT_CHANGED',
        'RIDE_CHANGED',
        'RENTAL_CHANGED'
      }.contains(check['code']));

  static TripData? _leg(dynamic raw) {
    if (raw == null) return null;
    if (raw['availability'] != 'AVAILABLE') {
      return {'id': raw['id'], 'availability': raw['availability']};
    }
    return TripData.from(raw);
  }
}

class EventGroups {
  final bool organizer, attending, hasMore;
  final int page;
  final List<TripData> groups;
  EventGroups.fromJson(Map raw)
      : page = raw['page'] ?? 0,
        hasMore = raw['has_more'] == true,
        organizer = raw['organizer'] == true,
        attending = raw['attending'] == true,
        groups = (raw['groups'] as List? ?? [])
            .whereType<Map>()
            .where((g) =>
                g['can_lead'] == true ||
                raw['organizer'] == true ||
                (raw['attending'] == true && g['state'] == 'LISTED'))
            .map((g) => TripData.from(g))
            .toList();
}

class EventTravelService {
  final String eventId;
  EventTravelService(this.eventId);
  String get _trip => '/rides/me/event-trips/${Uri.encodeComponent(eventId)}';
  String get _groups => '/rides/event-groups/${Uri.encodeComponent(eventId)}';
  static Future<({List<TripData> entries, bool hasMore})> saved(
      int page) async {
    final data = await ApiClient.get('/rides/me/event-trips?page=$page');
    return (
      entries: <TripData>[
        for (final item in data['trips'])
          {'event_id': item['event_id'], 'updated_at': item['updated_at']}
      ],
      hasMore: data['has_more'] == true
    );
  }

  static Future<({List<TripData> entries, bool hasMore})> ownerListings(
      String rideId, int page) async {
    final data = await ApiClient.get(
        '/rides/${Uri.encodeComponent(rideId)}/event-listings?page=$page');
    return (
      entries: <TripData>[
        for (final row in data['listings'])
          {'event_id': row['event_id'], 'revision': row['revision']}
      ],
      hasMore: data['has_more'] == true
    );
  }

  Future<EventTrip> trip() async =>
      EventTrip.fromJson(await ApiClient.get(_trip));
  Future<EventTrip> link(EventTrip current,
          {required String? rideId, required String? bookingId}) async =>
      EventTrip.fromJson(await ApiClient.put(_trip, body: {
        'expected_revision': current.revision,
        'ride_id': rideId,
        'booking_id': bookingId
      }));
  Future<EventTrip> discard(EventTrip current) async => EventTrip.fromJson(
      await ApiClient.delete('$_trip?expected_revision=${current.revision}'));
  Future<EventGroups> directory({int page = 0}) async =>
      EventGroups.fromJson(await ApiClient.get('$_groups?page=$page'));
  Future<EventGroups> groupAction(
          String rideId, String action, int revision) async =>
      EventGroups.fromJson(await ApiClient.post(
          '$_groups/${Uri.encodeComponent(rideId)}/$action',
          body: {'expected_revision': revision}));
}
