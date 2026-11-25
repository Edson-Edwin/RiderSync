import 'package:flutter/material.dart';
import '../../core/network/api_client.dart';
import '../../services/api_service.dart';
import 'tool_page.dart';

class DepartureBoardScreen extends StatelessWidget {
  final String rideId, userId;
  const DepartureBoardScreen(
      {super.key, required this.rideId, required this.userId});

  String get path => '/rides/$rideId/departure-board';

  Future<void> assign(BuildContext context, ToolWrite write,
      Map<String, String> riders, Map<String, String> assignees) async {
    final form = await toolForm(context, 'Assign a follow-up', [
      ToolField('rider_id', 'Rider to follow up with', options: riders),
      ToolField('assignee_id', 'Assign to', options: assignees),
      const ToolField('note', 'What needs doing?', multiline: true),
    ]);
    if (form == null || !context.mounted) return;
    final collection = '$path/follow-ups';
    await write(() => createToolRecord(context, collection, form,
        (id) => ApiClient.put('$collection/$id', body: form)));
  }

  @override
  Widget build(BuildContext context) => ToolPage(
      title: 'Departure board',
      load: () async {
        final board = Json.from(await ApiClient.get(path));
        final people = await ApiService.participants(rideId);
        return {
          ...board,
          'names': {for (final p in people) p['user_id']: p['full_name']}
        };
      },
      content: (ctx, d, write) {
        final members = rows(d['members']), tasks = rows(d['follow_ups']);
        String name(dynamic id) {
          if (id == null) return 'Unassigned';
          if (id == userId) return 'You';
          return d['names'][id]?.toString() ?? 'Rider $id';
        }

        final riders = {
          for (final m in members) m['user_id'].toString(): name(m['user_id'])
        };
        final assignees = {
          for (final m in members)
            if (['CO_LEADER', 'SWEEP'].contains(m['role']))
              m['user_id'].toString():
                  '${name(m['user_id'])} · ${readable(m['role'])}'
        };
        final writable = d['writable'] == true,
            canAssign = writable && d['can_assign'] == true;
        return [
          Text(
              "${d['checked_in']} checked in · ${d['joining_later']} joining later · ${d['awaiting_confirmation']} awaiting confirmation",
              style: Theme.of(ctx).textTheme.titleMedium),
          for (final m in members)
            ListTile(
                title: Text(name(m['user_id'])),
                subtitle: Text([
                  readable(m['role']),
                  'RSVP · ${m['rsvp'] == 'UNKNOWN' ? 'no reply' : readable(m['rsvp'])}',
                  if (m['departure_confirmed'] == true) 'Checked in',
                  if (m['left_early'] == true) 'Left early',
                  if (m['departure_confirmed'] != true &&
                      m['left_early'] != true)
                    switch (m['rsvp']) {
                      'LATE' => 'Joining later',
                      'NOT_GOING' => 'Not going',
                      _ => 'Awaiting confirmation'
                    }
                ].join(' · '))),
          const Divider(),
          const Text('Follow-ups'),
          if (tasks.isEmpty) const Text('No follow-ups yet.'),
          for (final t in tasks) ...[
            ListTile(
                title: Text(t['note']),
                subtitle: Text(
                    "${t['resolved'] == true ? 'Resolved' : 'Open'} · ${name(t['rider_id'])}\nAssigned to ${name(t['assignee_id'])}")),
            Wrap(children: [
              if (writable && (canAssign || t['assignee_id'] == userId))
                TextButton(
                    onPressed: () => write(() => ApiClient.put(
                        "$path/follow-ups/${t['id']}/resolution",
                        body: {'resolved': t['resolved'] != true})),
                    child: Text(t['resolved'] == true
                        ? 'Reopen follow-up'
                        : 'Mark resolved')),
              if (canAssign &&
                  t['resolved'] != true &&
                  assignees.keys.any((id) => id != t['assignee_id']))
                TextButton(
                    onPressed: () async {
                      final form = await toolForm(ctx, 'Reassign follow-up', [
                        ToolField('assignee_id', 'Assign to',
                            options: assignees,
                            initial: t['assignee_id'] ?? ''),
                      ]);
                      if (form != null) {
                        await write(() => ApiClient.put(
                            "$path/follow-ups/${t['id']}/assignee",
                            body: form));
                      }
                    },
                    child: const Text('Reassign')),
            ]),
          ],
          if (canAssign && assignees.isNotEmpty)
            FilledButton(
                onPressed: () => assign(ctx, write, riders, assignees),
                child: const Text('Assign follow-up')),
          if (canAssign && assignees.isEmpty)
            const Text(
                'An accepted co-leader or sweep is needed to assign a follow-up.'),
        ];
      });
}

const _welcomeFields = {
  'landmark': 'Meeting landmark',
  'signals': 'Riding signals',
  'pace': 'Pace',
  'overtaking': 'Overtaking policy',
  'separation': 'If separated'
};

class ClubWelcomeScreen extends StatelessWidget {
  final String clubId, userId;
  const ClubWelcomeScreen(
      {super.key, required this.clubId, required this.userId});
  @override
  Widget build(BuildContext context) {
    final path = '/rides/clubs/$clubId/welcome';
    return ToolPage(
        title: 'First-ride welcome',
        load: () async => Json.from(await ApiClient.get(path)),
        content: (ctx, data, write) {
          final card = data['card'] as Map? ?? {};
          final linkable = rows(data['linkable_rides']);
          return [
            if (card.isEmpty)
              const Text('The club hasn’t added a welcome card yet.'),
            if (card.isNotEmpty)
              for (final e in _welcomeFields.entries)
                ListTile(
                    title: Text(e.value),
                    subtitle: Text(card[e.key].toString())),
            if (data['can_edit'] == true)
              OutlinedButton(
                  onPressed: () async {
                    final form = await toolForm(ctx, 'Edit welcome card', [
                      for (final e in _welcomeFields.entries)
                        ToolField(e.key, e.value,
                            initial: card[e.key]?.toString() ?? '',
                            multiline: true)
                    ]);
                    if (form != null) {
                      await write(() => ApiClient.put(path, body: form));
                    }
                  },
                  child: Text(card.isEmpty
                      ? 'Create welcome card'
                      : 'Edit welcome card')),
            const Divider(),
            const Text('Meet your ride buddy'),
            if (rows(data['rides']).isEmpty)
              const Text('Join a linked club ride to arrange a buddy.'),
            for (final r in rows(data['rides']))
              ListTile(
                  title: Text(r['title']),
                  trailing: const Icon(Icons.navigate_next),
                  onTap: () => Navigator.push(
                      ctx,
                      MaterialPageRoute(
                          builder: (_) => BuddyScreen(
                              path: "$path/rides/${r['id']}/buddies",
                              title: r['title'],
                              userId: userId,
                              landmark: card['landmark'] as String?)))),
            if (data['can_edit'] == true && linkable.isNotEmpty)
              OutlinedButton(
                  onPressed: () async {
                    final form = await toolForm(
                        ctx,
                        'Link a club ride',
                        [
                          ToolField('id', 'Ride you lead', options: {
                            for (final r in linkable)
                              r['id'].toString(): r['title'].toString()
                          }),
                        ],
                        confirm: 'Link ride');
                    if (form != null) {
                      await write(
                          () => ApiClient.put("$path/rides/${form['id']}"));
                    }
                  },
                  child: const Text('Link one of your rides')),
          ];
        });
  }
}

class BuddyScreen extends StatelessWidget {
  final String path, title, userId;
  final String? landmark;
  const BuddyScreen(
      {super.key,
      required this.path,
      required this.title,
      required this.userId,
      this.landmark});
  @override
  Widget build(BuildContext context) => ToolPage(
      title: title,
      load: () async => Json.from(await ApiClient.get(path)),
      content: (ctx, d, write) {
        final requests = rows(d['requests']);
        return [
          if (d['can_request'] == true)
            FilledButton(
                onPressed: () =>
                    write(() => ApiClient.put('$path/requests/me')),
                child: const Text('Request a first-ride buddy')),
          if (d['can_accept'] == true &&
              requests
                  .any((r) => r['rider_id'] != userId && r['buddy_id'] == null))
            const Text(
                'Experienced members can volunteer to meet a new rider at departure.'),
          for (final r in requests)
            if (r['rider_id'] == userId || r['buddy_id'] == userId) ...[
              ListTile(
                  title: Text(r['buddy_id'] == null
                      ? 'Your buddy request is open.'
                      : "Meet ${r['rider_id'] == userId ? r['buddy_name'] : r['rider_name']}"),
                  subtitle: r['buddy_id'] == null
                      ? null
                      : Text(landmark ?? 'At the ride departure')),
              OutlinedButton(
                  onPressed: () =>
                      write(() => ApiClient.delete('$path/requests/me')),
                  child: Text(r['buddy_id'] == userId
                      ? 'Release buddy assignment'
                      : 'Cancel my request')),
            ] else if (d['can_accept'] == true && r['buddy_id'] == null)
              ListTile(
                  title: Text(r['rider_name'] ?? 'Rider'),
                  trailing: TextButton(
                      onPressed: () => write(() => ApiClient.put(
                          "$path/requests/${r['rider_id']}/accept")),
                      child: const Text('Be their buddy'))),
          if (requests.isEmpty)
            const Text('No buddy requests on this ride yet.'),
        ];
      });
}

class RideBuddyMeetingScreen extends StatelessWidget {
  final String rideId;
  const RideBuddyMeetingScreen({super.key, required this.rideId});

  @override
  Widget build(BuildContext context) => ToolPage(
      title: 'Your departure buddy',
      load: () async =>
          {'meetings': await ApiClient.get('/rides/$rideId/my-buddies')},
      content: (_, d, write) => [
            if (rows(d['meetings']).isEmpty)
              const Text('You have no buddy assignment for this ride.'),
            for (final m in rows(d['meetings']))
              ListTile(
                  title: Text("Meet ${m['partner_name']}"),
                  subtitle: Text(
                      "${m['landmark'] ?? 'At the ride departure'} · ${m['club_name']}")),
          ]);
}
