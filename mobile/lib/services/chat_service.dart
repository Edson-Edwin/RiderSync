import 'dart:math';
import '../core/network/api_client.dart';
import 'api_service.dart';
import '../models/chat_summary.dart';

class ChatService {
  static Future<Map<String, dynamic>> messages(String rideId,
          {String? before}) async =>
      Map<String, dynamic>.from(
          await ApiClient.get('/chat/messages?${ApiService.query({
            'ride_id': rideId,
            if (before != null) 'before_sequence': before,
          })}'));

  static Future<ChatSummary> summary(
      String rideId, SummaryScope scope, int generation,
      {ChatSummary? previous}) async {
    final query = ApiService.query({
      'ride_id': rideId,
      'summary': scope.name,
      if (previous != null) 'known_snapshot': previous.snapshotId
    });
    final response = await ApiClient.request('GET', '/chat/messages?$query',
        expectedGeneration: generation);
    return ChatSummary.fromJson(response, rideId, scope, previous: previous);
  }

  static Future<void> send(String rideId, String content, String key) async {
    final saved = await ApiClient.post('/chat/messages',
        headers: {'Idempotency-Key': key},
        body: {'ride_id': rideId, 'content': content});
    if (saved is! Map ||
        saved['id'] is! String ||
        (saved['id'] as String).isEmpty) {
      throw const FormatException(
          'Message delivery was not confirmed. Please retry.');
    }
  }

  static Future<void> pin(String rideId, String messageId, bool enabled) async {
    await ApiClient.post('/chat/actions', body: {
      'ride_id': rideId,
      'message_id': messageId,
      'action': 'pin',
      'enabled': enabled
    });
  }

  static Future<void> read(String rideId, List<String> ids) async {
    await ApiClient.post('/chat/receipts', body: {
      'ride_id': rideId,
      'message_ids': ids,
      'state': 'read',
    });
  }

  static String newSendKey() {
    final random = Random.secure();
    return List.generate(
            16, (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'))
        .join();
  }
}

/// Keeps history bounded without allowing a latest-page poll to reset its cursor.
class ChatMessageWindow {
  static const limit = 250;
  List<Map<String, dynamic>> messages = [];
  bool hasMore = false, browsingHistory = false;
  BigInt _clearedThrough = BigInt.zero;
  String? get before =>
      messages.isEmpty ? null : messages.first['sequence']?.toString();

  static BigInt sequence(Map message) =>
      BigInt.tryParse('${message['sequence']}') ?? BigInt.zero;
  String _key(Map message) =>
      message['id']?.toString() ??
      '${message['sender_id']}:${message['timestamp']}:${message['content']}';

  void reset() {
    messages = [];
    hasMore = false;
    browsingHistory = false;
    _clearedThrough = BigInt.zero;
  }

  void merge(Map<String, dynamic> page, {bool older = false}) {
    if (older) browsingHistory = true;
    final watermark =
        BigInt.tryParse('${page['cleared_through']}') ?? BigInt.zero;
    if (watermark > _clearedThrough) _clearedThrough = watermark;
    final incoming = (page['messages'] as List? ?? [])
        .map((m) => Map<String, dynamic>.from(m as Map));
    final byId = <String, Map<String, dynamic>>{
      for (final m in messages) _key(m): m,
      for (final m in incoming) _key(m): m,
    };
    final merged = byId.values
        .where((m) =>
            _clearedThrough == BigInt.zero || sequence(m) > _clearedThrough)
        .toList()
      ..sort((a, b) => sequence(a).compareTo(sequence(b)));
    if (merged.length > limit) {
      // While browsing history, retain the oldest displayed cursor; new arrivals
      // are available through Back to latest, rather than evicting older pages.
      messages = browsingHistory
          ? merged.take(limit).toList()
          : merged.skip(merged.length - limit).toList();
    } else {
      messages = merged;
    }
    if (older || !browsingHistory) hasMore = page['has_more'] == true;
  }
}
