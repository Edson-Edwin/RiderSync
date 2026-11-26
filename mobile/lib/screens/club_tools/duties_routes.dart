import 'package:flutter/material.dart';
import '../../core/network/api_client.dart';
import '../../models/ride_model.dart';
import '../../services/club_service.dart';
import '../create_ride_screen.dart';
import '../club_series_screen.dart';
import 'tool_page.dart';

const _duties = {
  'MEMBERSHIP': 'Membership requests',
  'ROUTES': 'Route plans',
  'VOLUNTEERS': 'Volunteer coordination',
  'TREASURER': 'Treasurer'
};

class ClubDutiesScreen extends StatefulWidget {
  final String clubId, userId;
  const ClubDutiesScreen(
      {super.key, required this.clubId, required this.userId});
  @override
  State<ClubDutiesScreen> createState() => _ClubDutiesScreenState();
}

class _ClubDutiesScreenState extends State<ClubDutiesScreen> {
  String? before;
  @override
  Widget build(BuildContext context) {
    final club = Clubs(widget.clubId), path = club.path;
    final userId = widget.userId;
    return ToolPage(
        key: ValueKey(before),
        title: 'Club duties',
        load: () async {
          final data = Json.from(await ApiClient.get(before == null
              ? '$path/duties'
              : '$path/duties?before=${Uri.encodeQueryComponent(before!)}'));
          return {
            ...data,
            'members': (await club.read()).members,
            'tasks': await ApiClient.get('$path/volunteers')
          };
        },
        content: (ctx, d, write) {
          final members = {
            for (final m in d['members'] as List<ClubMember>)
              if (m.status == 'ACCEPTED') m.id: m.name
          };
          final mine =
              (d['mine'] as List).map((v) => _duties[v] ?? v).join(', ');
          return [
            Text(mine.isEmpty ? 'No delegated duties.' : 'Your duties: $mine'),
            for (final a in rows(d['assignments']))
              ListTile(
                  title:
                      Text("${members[a['user_id']]} · ${_duties[a['duty']]}"),
                  subtitle: Text(a['expires_at'] == null
                      ? 'Ongoing'
                      : "Ends ${DateTime.parse(a['expires_at']).toLocal()}"),
                  trailing: d['can_assign'] == true
                      ? IconButton(
                          tooltip: 'End duty',
                          icon: const Icon(Icons.remove_circle_outline),
                          onPressed: () async {
                            if (await toolForm(ctx, 'End this duty?', [],
                                    confirm: 'End duty') !=
                                null) {
                              await write(() => ApiClient.delete(
                                  "$path/duties/${a['user_id']}/${a['duty']}"));
                            }
                          })
                      : null),
            if (d['can_assign'] == true &&
                members.keys.any((id) => id != userId))
              FilledButton(
                  onPressed: () async {
                    final fields = await toolForm(ctx, 'Assign duty', [
                      ToolField('target', 'Member',
                          options: {...members}..remove(userId)),
                      const ToolField('duty', 'Duty', options: _duties),
                      const ToolField('end', 'Last day (YYYY-MM-DD, optional)',
                          optional: true)
                    ]);
                    if (fields != null) {
                      await write(() {
                        final end = fields['end']!.isEmpty
                            ? null
                            : clubDate(fields['end']!);
                        final expires = end == null
                            ? null
                            : DateTime(end.year, end.month, end.day + 1)
                                .toUtc()
                                .toIso8601String();
                        return ApiClient.put(
                            "$path/duties/${fields['target']}/${fields['duty']}",
                            body: {'expires_at': expires});
                      });
                    }
                  },
                  child: const Text('Assign duty')),
            const Divider(),
            const Text('Volunteer tasks'),
            for (final t in rows(d['tasks']))
              ListTile(
                  title: Text(t['task']),
                  subtitle: Text(members[t['user_id']] ?? 'Former member'),
                  trailing: t['completed'] == true
                      ? const Icon(Icons.check)
                      : TextButton(
                          onPressed: () => write(() => ApiClient.put(
                              "$path/volunteers/${t['id']}/complete")),
                          child: const Text('Complete'))),
            if ((d['mine'] as List).contains('VOLUNTEERS'))
              OutlinedButton(
                  onPressed: () async {
                    final fields =
                        await toolForm(ctx, 'Coordinate a volunteer', [
                      ToolField('user_id', 'Volunteer', options: members),
                      const ToolField('task', 'Task')
                    ]);
                    if (fields != null && ctx.mounted) {
                      await write(() => createToolRecord(
                          ctx,
                          '$path/volunteers',
                          fields,
                          (key) => ApiClient.post('$path/volunteers',
                              body: {...fields, 'id': key})));
                    }
                  },
                  child: const Text('Assign volunteer task')),
            if (rows(d['audit']).isNotEmpty) const Divider(),
            for (final e in rows(d['audit']))
              ListTile(
                  title: Text(
                      "${e['actor_name']} · ${readable(e['action'])} · ${e['target_name']}"),
                  subtitle: Text(
                      "${readable(e['duty'] ?? 'role')} · ${DateTime.parse(e['changed_at']).toLocal()}")),
            if (before != null)
              TextButton(
                  onPressed: () => setState(() => before = null),
                  child: const Text('Latest changes')),
            if (rows(d['audit']).length == 50)
              TextButton(
                  onPressed: () => setState(
                      () => before = rows(d['audit']).last['id'].toString()),
                  child: const Text('Older changes')),
          ];
        });
  }
}

const _kinds = {
  'ENTRANCE': 'Meeting entrance',
  'FUEL': 'Reliable fuel stop',
  'REGROUP': 'Regroup point',
  'ADVICE': 'Local advice'
};

class ClubRoutesScreen extends StatelessWidget {
  final String clubId;
  const ClubRoutesScreen({super.key, required this.clubId});
  @override
  Widget build(BuildContext context) {
    final path = Clubs(clubId).path;
    return ToolPage(
        title: 'Club route library',
        load: () async => {
              'routes': await ApiClient.get('$path/routes'),
              'duties': await ApiClient.get('$path/duties')
            },
        content: (ctx, d, write) {
          final manage = (d['duties']['mine'] as List).contains('ROUTES');
          Future<void> edit(Json? route) async {
            RideModel? source;
            if (route == null) {
              source = await Navigator.push<RideModel>(ctx,
                  MaterialPageRoute(builder: (_) => const SourceRidePicker()));
              if (source == null || !ctx.mounted) return;
            }
            final result = await Navigator.push<Json>(
                ctx,
                MaterialPageRoute(
                    builder: (_) => _RouteNotes(
                        route: route, name: route?['name'] ?? source!.title)));
            if (result == null || !ctx.mounted) return;
            final body = {
              ...result,
              'expected_revision': route?['revision'] ?? 0,
              if (source != null) 'source_ride_id': source.id
            };
            Future<dynamic> save(String key) =>
                ApiClient.put('$path/routes/$key', body: body);
            await write(() => route == null
                ? createToolRecord(ctx, '$path/routes', body, save)
                : save(route['id']));
          }

          return [
            if (manage)
              FilledButton(
                  onPressed: () => edit(null),
                  child: const Text('Save a ride to the library')),
            if (rows(d['routes']).isEmpty)
              const Text('No saved club routes yet.'),
            for (final r in rows(d['routes']))
              Card(
                  child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(r['name'],
                                style: Theme.of(ctx).textTheme.titleMedium),
                            for (final n in rows(r['notes']))
                              ListTile(
                                  title: Text(
                                      "${_kinds[n['kind']]} · ${n['text']}"),
                                  subtitle:
                                      Text("Last ridden ${n['last_ridden']}")),
                            if (manage)
                              TextButton(
                                  onPressed: () => edit(r),
                                  child: const Text('Edit library notes')),
                            if (manage)
                              OutlinedButton(
                                  onPressed: () => write(() async {
                                        final response = await ApiClient.get(
                                            "$path/routes/${r['id']}/draft?expected_revision=${r['revision']}");
                                        final draft =
                                            Json.from(response['draft']);
                                        if (ctx.mounted) {
                                          await Navigator.push(
                                              ctx,
                                              MaterialPageRoute(
                                                  builder: (_) =>
                                                      CreateRideScreen(
                                                          clubDraft: draft)));
                                        }
                                      }),
                                  child: const Text(
                                      'Copy to private ride planner')),
                          ]))),
          ];
        });
  }
}

DateTime clubDate(String text) {
  final d = DateTime.tryParse(text);
  if (d == null ||
      !RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(text) ||
      d.toIso8601String().substring(0, 10) != text) {
    throw const FormatException('Enter a valid date as YYYY-MM-DD.');
  }
  return d;
}

class _RouteNotes extends StatefulWidget {
  final Json? route;
  final String name;
  const _RouteNotes({required this.route, required this.name});
  @override
  State<_RouteNotes> createState() => _RouteNotesState();
}

class _RouteNotesState extends State<_RouteNotes> {
  late String name = widget.name;
  late List<Json> notes = rows(widget.route?['notes']);
  String? error;
  Future<void> edit([int? i]) async {
    final n = i == null ? <String, dynamic>{} : notes[i];
    final f = await toolForm(context, 'Route note', [
      ToolField('kind', 'Note type',
          options: _kinds, initial: n['kind'] ?? 'ENTRANCE'),
      ToolField('text', 'Note', multiline: true, initial: n['text'] ?? ''),
      ToolField('last_ridden', 'Last ridden (YYYY-MM-DD)',
          initial: n['last_ridden'] ?? '')
    ]);
    if (f == null || !mounted) return;
    try {
      clubDate(f['last_ridden']!);
    } on FormatException catch (e) {
      setState(() => error = e.message);
      return;
    }
    setState(() {
      if (i == null) {
        notes.add(f);
      } else {
        notes[i] = f;
      }
      error = null;
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Library route')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        TextFormField(
            initialValue: name,
            decoration: const InputDecoration(labelText: 'Route name'),
            onChanged: (v) => setState(() => name = v.trim())),
        for (final (i, n) in notes.indexed)
          ListTile(
              title: Text(n['text']),
              subtitle: Text("${_kinds[n['kind']]} · ${n['last_ridden']}"),
              onTap: () => edit(i),
              trailing: IconButton(
                  tooltip: 'Remove note',
                  icon: const Icon(Icons.delete_outline),
                  onPressed: () => setState(() => notes.removeAt(i)))),
        if (error != null) Text(error!),
        TextButton(
            onPressed: notes.length >= 16 ? null : edit,
            child: const Text('Add dated route note')),
        FilledButton(
            onPressed: name.isEmpty ||
                    !notes.any((note) => note['kind'] == 'ENTRANCE')
                ? null
                : () => Navigator.pop(context, {'name': name, 'notes': notes}),
            child: const Text('Save library route')),
      ]));
}
