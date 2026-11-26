import 'package:flutter/material.dart';
import '../../core/network/api_client.dart';
import '../../services/club_service.dart';
import 'tool_page.dart';

class ClubPollsScreen extends StatefulWidget {
  final String clubId;
  const ClubPollsScreen({super.key, required this.clubId});
  @override
  State<ClubPollsScreen> createState() => _ClubPollsScreenState();
}

class _ClubPollsScreenState extends State<ClubPollsScreen> {
  final cursors = <String>[];
  @override
  Widget build(BuildContext context) {
    final path = '${Clubs(widget.clubId).path}/polls';
    final suffix = cursors.isEmpty
        ? ''
        : '?before=${Uri.encodeQueryComponent(cursors.last)}';
    return ToolPage(
        key: ValueKey(suffix),
        title: 'Ride polls',
        load: () async => Json.from(await ApiClient.get(path + suffix)),
        content: (ctx, d, write) => [
              if (rows(d['polls']).isEmpty) const Text('No ride polls.'),
              for (final poll in rows(d['polls']))
                ListTile(
                    title: Text(poll['title']),
                    subtitle: Text(readable(poll['status'])),
                    onTap: () => Navigator.push(
                        ctx,
                        MaterialPageRoute(
                            builder: (_) =>
                                _PollDetail(path: "$path/${poll['id']}")))),
              if (cursors.isNotEmpty)
                TextButton(
                    onPressed: () => setState(cursors.removeLast),
                    child: const Text('Previous polls')),
              if (d['has_more'] == true && rows(d['polls']).isNotEmpty)
                TextButton(
                    onPressed: () => setState(
                        () => cursors.add(rows(d['polls']).last['id'])),
                    child: const Text('More polls')),
            ]);
  }
}

class _PollDetail extends StatelessWidget {
  final String path;
  const _PollDetail({required this.path});
  @override
  Widget build(BuildContext context) => ToolPage(
      title: 'Ride poll',
      load: () async => Json.from(await ApiClient.get(path)),
      content: (ctx, d, write) {
        final dates = [
          for (final date in d['departures'])
            DateTime.parse(date).toLocal().toString()
        ];
        final routes = List<String>.from(d['routes']);
        final response = d['my_response'] as Map? ?? {};
        final chosen = List<int>.from(response['available_departures'] ?? []);
        return [
          Text(d['poll']['title'], style: Theme.of(ctx).textTheme.titleLarge),
          for (var i = 0; i < dates.length; i++)
            Text("${dates[i]} · ${d['departure_votes'][i]} available"),
          for (var i = 0; i < routes.length; i++)
            Text("${routes[i]} · ${d['route_votes'][i]} votes"),
          if (d['poll']['status'] == 'CONFIRMED')
            Text(
                "Confirmed plan · ${dates[d['chosen_departure']]} · ${routes[d['chosen_route']]}"),
          if (d['poll']['status'] == 'OPEN')
            FilledButton(
                onPressed: () async {
                  final decision = await toolForm(ctx, 'Your response', [
                    ToolField('decision', 'Response',
                        initial: response['decision'] ?? 'VOTE',
                        options: const {
                          'VOTE': 'Share availability',
                          'ABSTAIN': 'Abstain',
                          'UNAVAILABLE': 'Cannot attend'
                        })
                  ]);
                  if (decision == null || !ctx.mounted) return;
                  final available = <int>[];
                  int? route;
                  if (decision['decision'] == 'VOTE') {
                    final fields = await toolForm(ctx, 'Share availability', [
                      for (var i = 0; i < dates.length; i++)
                        ToolField('date$i', dates[i],
                            initial: chosen.contains(i) ? 'yes' : 'no',
                            options: const {
                              'yes': 'Available',
                              'no': 'Unavailable'
                            }),
                      ToolField('route', 'Preferred route',
                          initial:
                              response['route_choice']?.toString() ?? 'none',
                          options: {
                            'none': 'No preference',
                            for (var i = 0; i < routes.length; i++)
                              '$i': routes[i]
                          })
                    ]);
                    if (fields == null || !ctx.mounted) return;
                    for (var i = 0; i < dates.length; i++) {
                      if (fields['date$i'] == 'yes') available.add(i);
                    }
                    route = int.tryParse(fields['route']!);
                  }
                  await write(() {
                    if (decision['decision'] == 'VOTE' && available.isEmpty) {
                      throw const FormatException(
                          'Choose a departure you can make.');
                    }
                    return ApiClient.put('$path/response', body: {
                      ...decision,
                      'available_departures': available,
                      'route_choice': route
                    });
                  });
                },
                child: Text(
                    response.isEmpty ? 'Respond to poll' : 'Update response')),
        ];
      });
}
