class SummarySource {
  final String sender, text;
  const SummarySource(this.sender, this.text);
}

class SummaryPoint {
  final String label, text;
  final List<SummarySource> sources;
  const SummaryPoint(this.label, this.text, this.sources);
}

enum SummaryScope { recent, unread }

class ChatSummary {
  final int messageCount;
  final String verification, snapshotId;
  final List<SummaryPoint> highlights, tasks;
  const ChatSummary(this.messageCount, this.verification, this.snapshotId,
      this.highlights, this.tasks);

  factory ChatSummary.fromJson(dynamic value, String rideId, SummaryScope scope,
      {ChatSummary? previous}) {
    const invalid =
        FormatException('This chat summary is unavailable. Please retry.');
    if (value is! Map ||
        value['version'] != 1 ||
        value['ride_id'] != rideId ||
        value['scope'] != scope.name ||
        value['message_count'] is! int ||
        value['message_count'] < 0 ||
        value['snapshot_id'] is! String ||
        !RegExp(r'^[a-f0-9]{64}$').hasMatch(value['snapshot_id'] as String)) {
      throw invalid;
    }
    final snapshotId = value['snapshot_id'] as String;
    if (value['unchanged'] == true) {
      if (previous == null ||
          snapshotId != previous.snapshotId ||
          previous.messageCount != value['message_count']) {
        throw invalid;
      }
      return previous;
    }
    if (!const {'PASS', 'NEEDS_REVIEW', 'FAIL'}
        .contains(value['verification'])) {
      throw invalid;
    }
    final count = value['message_count'] as int;
    final verification = value['verification'] as String;
    if (verification == 'FAIL') {
      return ChatSummary(count, verification, snapshotId, [], []);
    }
    final sources = <String, SummarySource>{};
    for (final raw in value['sources'] as List) {
      sources[raw['id'] as String] =
          SummarySource(raw['sender_name'] as String, raw['text'] as String);
    }
    List<SummarySource> evidence(Map item) {
      final ids = item['source_ids'];
      if (ids is! List || ids.isEmpty || !ids.every(sources.containsKey)) {
        throw invalid;
      }
      return [for (final id in ids) sources[id]!];
    }

    String readable(String text) => text.isEmpty
        ? ''
        : text[0].toUpperCase() + text.substring(1).replaceAll('_', ' ');
    return ChatSummary(count, verification, snapshotId, [
      for (final item in value['highlights'] as List)
        SummaryPoint(readable(item['category'] as String),
            item['text'] as String, evidence(item)),
    ], [
      for (final item in value['tasks'] as List)
        SummaryPoint(
            [
              readable(item['status'] as String),
              item['owner'] as String? ?? 'Owner unclear',
              if (item['deadline'] != null) 'Due ${item['deadline']}',
            ].join(' · '),
            item['task'] as String,
            evidence(item)),
    ]);
  }
}
