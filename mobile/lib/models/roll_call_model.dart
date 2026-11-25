class RollCallMember {
  final String id, rsvp;
  final bool departed, checkedIn, finished, leftEarly, membershipActive;
  final DateTime? lastSeen;
  RollCallMember.fromJson(Map json)
      : id = json['user_id'] as String,
        rsvp = json['rsvp'] as String,
        departed = json['departure_confirmed'] == true,
        checkedIn = json['checkpoint_confirmed'] == true,
        finished = json['finished'] == true,
        leftEarly = json['left_early'] == true,
        membershipActive = json['membership_active'] != false,
        lastSeen = DateTime.tryParse(json['last_seen_at'] as String? ?? '');

  String get rsvpLabel => switch (rsvp) {
        'GOING' => 'Going',
        'NOT_GOING' => 'Not going',
        'LATE' => 'Joining late',
        _ => 'No response'
      };

  bool confirmed(String phase) => switch (phase) {
        'DEPARTURE' => departed,
        'CHECKPOINT' => checkedIn,
        'FINISH' => finished,
        _ => false
      };

  bool expected(String phase) =>
      !leftEarly &&
      rsvp != 'NOT_GOING' &&
      !(phase == 'DEPARTURE' && rsvp == 'LATE');

  String status(String phase) {
    if (leftEarly) return 'Left intentionally';
    if (confirmed(phase)) return 'Confirmed';
    if (!expected(phase)) return rsvpLabel;
    return 'Awaiting confirmation';
  }

  String sharedLocationAgeLabel(DateTime now) {
    if (lastSeen == null) return 'No shared location available';
    final age = now.difference(lastSeen!);
    if (age.isNegative) return 'Location update time unavailable';
    if (age.inDays >= 1) return 'Last shared location ${age.inDays}d ago';
    if (age.inHours >= 1) return 'Last shared location ${age.inHours}h ago';
    if (age.inMinutes >= 1) return 'Last shared location ${age.inMinutes}m ago';
    return 'Last shared location less than a minute ago';
  }
}

class RideRollCall {
  final bool enabled, canManage;
  final int revision;
  final String phase;
  final String? checkpoint, rideStatus;
  final List<RollCallMember> members;
  final List<Map> history;
  RideRollCall.fromJson(Map json)
      : enabled = json['enabled'] == true,
        canManage = json['can_manage'] == true,
        revision = json['revision'] as int,
        phase = json['phase'] as String,
        checkpoint = json['checkpoint_name'] as String?,
        rideStatus = json['ride_status'] as String?,
        members = (json['members'] as List)
            .map((m) => RollCallMember.fromJson(m))
            .toList(),
        history = (json['history'] as List).cast<Map>();
  String get phaseLabel => switch (phase) {
        'DEPARTURE' => 'Pre-departure',
        'CHECKPOINT' => checkpoint ?? 'Checkpoint',
        'FINISH' => 'Final check-out',
        _ => 'Unknown phase'
      };
  bool get knownPhase => ['DEPARTURE', 'CHECKPOINT', 'FINISH'].contains(phase);
  List<RollCallMember> get missing =>
      members.where((m) => m.expected(phase) && !m.confirmed(phase)).toList();
}
