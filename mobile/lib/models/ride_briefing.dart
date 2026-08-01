const briefingChoices = <String, Map<String, String>>{
  'experience_level': {
    'NEW_RIDER_FRIENDLY': 'New-rider friendly',
    'SOME_EXPERIENCE': 'Some group riding experience',
    'EXPERIENCED': 'Experienced riders'
  },
  'pace_policy': {
    'SOCIAL': 'Social pace',
    'STEADY': 'Steady group pace',
    'REGROUP_AT_STOPS': 'Regroup at stops'
  },
  'terrain': {
    'PAVED': 'Paved roads',
    'MIXED': 'Mixed surfaces',
    'UNPAVED': 'Unpaved roads'
  },
  'approval_policy': {
    'OPEN': 'Open admission',
    'APPROVAL_REQUIRED': 'Organizer approval required'
  },
  'pillion_policy': {
    'WELCOME': 'Pillions welcome',
    'ASK_FIRST': 'Ask before bringing a pillion',
    'SOLO_ONLY': 'Solo riders only'
  },
};
const briefingLabels = {
  'experience_level': 'Experience',
  'pace_policy': 'Group pace',
  'terrain': 'Terrain',
  'approval_policy': 'Joining',
  'pillion_policy': 'Pillions'
};
const stopKinds = {'FUEL': 'Fuel', 'MEAL': 'Meal', 'REST': 'Rest'};

String stopPlanSummary(Map<String, dynamic> plan) => [
      if (stopKinds.containsKey(plan['kind'])) stopKinds[plan['kind']],
      if (plan['dwell_minutes'] != null) "${plan['dwell_minutes']} min",
      if ((plan['facilities'] as String? ?? '').trim().isNotEmpty)
        plan['facilities'],
    ].join(' · ');

String? returnTimeError(Map<String, dynamic> briefing, DateTime departure) {
  final value = briefing['estimated_return_at'];
  if (value == null || value == '') return null;
  final at = DateTime.tryParse(value);
  return at != null && at.isAfter(departure)
      ? null
      : 'Estimated return must be after departure.';
}
