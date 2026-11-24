import '../core/network/api_client.dart';

class HostedEvent {
  final String id, title, visibility, status, place;
  final DateTime? start;

  const HostedEvent._(this.id, this.title, this.visibility, this.status,
      this.place, this.start);

  factory HostedEvent.fromJson(Object? raw) {
    if (raw is! Map ||
        raw['id'] is! String ||
        (raw['id'] as String).isEmpty ||
        raw['title'] is! String) {
      throw const FormatException('The hosted event list is incomplete.');
    }
    final location = raw['location'];
    final parts = location is Map
        ? [location['location_name'], location['city']]
            .whereType<String>()
            .map((value) => value.trim())
            .where((value) => value.isNotEmpty)
            .toSet()
            .join(', ')
        : '';
    return HostedEvent._(
        raw['id'],
        raw['title'],
        raw['visibility']?.toString() ?? '',
        raw['status']?.toString() ?? '',
        parts,
        DateTime.tryParse(raw['start_at']?.toString() ?? ''));
  }
}

typedef HostedEventPage = ({List<HostedEvent> events, bool hasMore});

class HostedEventsService {
  static const pageSize = 30;

  static Future<HostedEventPage> page(int offset) async {
    final raw = await ApiClient.get('/events/hosted?offset=$offset');
    if (raw is! Map || raw['events'] is! List || raw['has_more'] is! bool) {
      throw const FormatException('The hosted event list is incomplete.');
    }
    final items = raw['events'] as List;
    if (items.length > pageSize || (items.isEmpty && raw['has_more'] == true)) {
      throw const FormatException('The hosted event page is invalid.');
    }
    return (
      events: items.map(HostedEvent.fromJson).toList(growable: false),
      hasMore: raw['has_more'] as bool
    );
  }
}
