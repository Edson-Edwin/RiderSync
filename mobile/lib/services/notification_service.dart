import '../core/network/api_client.dart';

final _reference = RegExp(
    r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$');

enum NotificationTarget { ride, invitation, event, booking, motorcycle }

class TripNotice {
  final String id, title, kind, objectType, objectId, emailStatus;
  final DateTime? created;
  final String? scheduledLocal;
  TripNotice.fromJson(Map value)
      : id = value['id'] as String,
        title = value['title'] as String,
        kind = value['kind'] as String,
        objectType = value['object_type'] as String,
        objectId = value['object_id'] as String,
        emailStatus = value['email_status'] as String,
        scheduledLocal = value['scheduled_local'] as String?,
        created = DateTime.tryParse(value['created_at'] as String);

  NotificationTarget? get target {
    if (!_reference.hasMatch(objectId)) return null;
    return switch (objectType) {
      'ride' when kind == 'RIDE_INVITED' || kind == 'RIDE_WAITLISTED' =>
        NotificationTarget.invitation,
      'ride' => NotificationTarget.ride,
      'motorcycle'
          when kind == 'GARAGE_SERVICE_DUE' || kind == 'GARAGE_DOCUMENT_DUE' =>
        NotificationTarget.motorcycle,
      'booking' => NotificationTarget.booking,
      'event' => NotificationTarget.event,
      _ => null,
    };
  }

  String get delivery => switch (emailStatus) {
        'IN_APP_ONLY' => 'In-app only',
        'QUEUED' => 'Email queued',
        'RETRYING' => 'Retrying email',
        'ACCEPTED' => 'Email accepted by provider',
        'DELIVERED' => 'Email delivery confirmed',
        'BOUNCED' => 'Email bounced',
        'SUPPRESSED' => 'Email paused after an address failure',
        'FAILED' => 'Email failed',
        'UNCERTAIN' => 'Email outcome unknown',
        _ => 'Email status unavailable',
      };
}

class NoticePreferences {
  final bool email;
  final String zone;
  final int lead;
  const NoticePreferences(this.email, this.zone, this.lead);
  factory NoticePreferences.fromJson(Map value) => NoticePreferences(
      value['operational_email'] as bool,
      value['time_zone'] as String,
      value['reminder_minutes'] as int);
  Map<String, dynamic> toJson() => {
        'operational_email': email,
        'time_zone': zone.trim(),
        'reminder_minutes': lead
      };
}

class NotificationService {
  static const _root = '/notifications/me';
  static Future<({List<TripNotice> items, bool more})> history(int page) async {
    final data = await ApiClient.get('$_root?page=$page');
    return (
      items: [for (final item in data['items']) TripNotice.fromJson(item)],
      more: data['has_more'] == true
    );
  }

  static Future<NoticePreferences> preferences() async =>
      NoticePreferences.fromJson(await ApiClient.get('$_root/preferences'));
  static Future<NoticePreferences> save(NoticePreferences value) async =>
      NoticePreferences.fromJson(
          await ApiClient.post('$_root/preferences', body: value.toJson()));
  static Future<List<String>> matrix() async {
    final data = await ApiClient.get('$_root/matrix');
    return [for (final row in data['items']) row['title'] as String];
  }
}
