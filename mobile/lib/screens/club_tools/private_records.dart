import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/network/api_client.dart';
import '../../core/storage/secure_storage.dart';
import '../../services/club_service.dart';
import 'duties_routes.dart' show clubDate;
import 'tool_page.dart';

const _categories = {
  'UNSAFE_RIDING': 'Unsafe riding',
  'HARASSMENT': 'Harassment',
  'NEAR_MISS': 'Near miss'
};

class ClubIncidentScreen extends StatefulWidget {
  final String clubId, userId;
  const ClubIncidentScreen(
      {super.key, required this.clubId, required this.userId});
  @override
  State<ClubIncidentScreen> createState() => _ClubIncidentScreenState();
}

class _ClubIncidentScreenState extends State<ClubIncidentScreen> {
  int page = 0;
  @override
  Widget build(BuildContext context) {
    final club = Clubs(widget.clubId), path = '${club.path}/incidents';
    final userId = widget.userId;
    return ToolPage(
        key: ValueKey(page),
        title: 'Private incident reports',
        load: () async => {
              'reports': await ApiClient.get('$path?summary=true&page=$page'),
              'members': (await club.read()).members
            },
        content: (ctx, d, write) {
          final members = (d['members'] as List<ClubMember>)
              .where((m) => m.status == 'ACCEPTED')
              .toList();
          final names = {for (final m in members) m.id: m.name};
          Future<String?> reviewer(String? subject) async {
            final eligible =
                members.where((m) => m.id != userId && m.id != subject);
            final officers =
                eligible.where((m) => ['OWNER', 'ORGANIZER'].contains(m.role));
            final candidates = officers.isEmpty ? eligible : officers;
            if (candidates.isEmpty) {
              ScaffoldMessenger.of(ctx).showSnackBar(const SnackBar(
                  content: Text(
                      'No independent club member is available to review this report.')));
              return null;
            }
            return (await toolForm(
                ctx,
                officers.isEmpty
                    ? 'Choose an alternate reviewer'
                    : 'Choose a reviewer',
                [
                  ToolField('id', 'Only this reviewer can respond',
                      options: {for (final m in candidates) m.id: m.name})
                ],
                confirm: 'Confirm reviewer'))?['id'];
          }

          return [
            const Text(
                'Only you and the assigned reviewer can read your report.'),
            FilledButton(
                onPressed: () async {
                  final form = await toolForm(
                      ctx,
                      'Report an incident',
                      [
                        const ToolField('category', 'Category',
                            options: _categories),
                        ToolField('subject_id', 'Member concerned (optional)',
                            optional: true,
                            options: {
                              '': 'None selected',
                              for (final m in members)
                                if (m.id != userId) m.id: m.name
                            }),
                        const ToolField('description', 'What happened?',
                            multiline: true)
                      ],
                      confirm: 'Choose reviewer');
                  if (form == null || !ctx.mounted) return;
                  final subject =
                      form['subject_id']!.isEmpty ? null : form['subject_id'];
                  String? id;
                  if (members.any((m) => m.id != userId && m.id != subject)) {
                    id = await reviewer(subject);
                    if (id == null) return;
                  } else if (await toolForm(ctx,
                          'Save privately until a reviewer is available?', [],
                          confirm: 'Save privately') ==
                      null) {
                    return;
                  }
                  if (!ctx.mounted) return;
                  final body = {
                    'category': form['category'],
                    'description': form['description'],
                    'subject_id': subject,
                    'reviewer_id': id
                  };
                  await write(() => createToolRecord(ctx, path, body,
                      (key) => ApiClient.put('$path/$key', body: body)));
                },
                child: const Text('Report privately')),
            for (final r in rows(d['reports']))
              Card(
                  child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(_categories[r['category']] ?? 'Report',
                                style: Theme.of(ctx).textTheme.titleMedium),
                            TextButton(
                                child: const Text('Read details'),
                                onPressed: () => Navigator.push(
                                    ctx,
                                    MaterialPageRoute(
                                        builder: (_) => ToolPage(
                                            title: 'Report details',
                                            load: () async => Json.from(
                                                await ApiClient.get(
                                                    "$path/${r['id']}")),
                                            content: (_, detail, __) => [
                                                  Text(detail['description']),
                                                  if (detail['response'] !=
                                                      null)
                                                    Text(
                                                        "Reviewer response · ${detail['response']}")
                                                ])))),
                            Text(
                                "Reviewer: ${names[r['reviewer_id']] ?? 'Unassigned'}"),
                            if (r['responded_at'] != null)
                              const Text('Responded')
                            else
                              const Text('Awaiting response'),
                            if (r['responded_at'] == null &&
                                r['reviewer_id'] == userId)
                              TextButton(
                                  onPressed: () async {
                                    final f = await toolForm(
                                        ctx,
                                        'Respond privately',
                                        [
                                          const ToolField('response',
                                              'Response to the rider',
                                              multiline: true)
                                        ],
                                        confirm: 'Send response');
                                    if (f != null) {
                                      await write(() => ApiClient.put(
                                          "$path/${r['id']}/response",
                                          body: f));
                                    }
                                  },
                                  child: const Text('Respond')),
                            if (r['responded_at'] == null &&
                                r['reporter_id'] == userId)
                              TextButton(
                                  onPressed: () async {
                                    final id = await reviewer(r['subject_id']);
                                    if (id != null) {
                                      await write(() => ApiClient.put(
                                          "$path/${r['id']}/reviewer",
                                          body: {'reviewer_id': id}));
                                    }
                                  },
                                  child: const Text('Change reviewer')),
                          ]))),
            if (page > 0)
              TextButton(
                  onPressed: () => setState(() => page--),
                  child: const Text('Previous reports')),
            if (rows(d['reports']).length == 25)
              TextButton(
                  onPressed: () => setState(() => page++),
                  child: const Text('Older reports')),
          ];
        });
  }
}

int rupeesToMinor(String raw) {
  final match = RegExp(r'^(\d{1,9})(?:\.(\d{1,2}))?$').firstMatch(raw.trim());
  if (match == null) {
    throw const FormatException(
        'Enter a positive rupee amount with up to two decimal places.');
  }
  final value =
      int.parse(match[1]!) * 100 + int.parse((match[2] ?? '').padRight(2, '0'));
  if (value <= 0 || value > 10000000000) {
    throw const FormatException(
        'Enter an amount from ₹0.01 to ₹100,000,000.00.');
  }
  return value;
}

String _money(int minor) =>
    '₹${minor ~/ 100}.${(minor % 100).toString().padLeft(2, '0')}';

class ClubLedgerScreen extends StatefulWidget {
  final String clubId, userId;
  const ClubLedgerScreen(
      {super.key, required this.clubId, required this.userId});
  @override
  State<ClubLedgerScreen> createState() => _ClubLedgerScreenState();
}

class _ClubLedgerScreenState extends State<ClubLedgerScreen> {
  int page = 0;
  @override
  Widget build(BuildContext context) {
    final club = Clubs(widget.clubId), path = '${club.path}/ledger';
    final userId = widget.userId;
    return ToolPage(
        key: ValueKey(page),
        title: 'Renewals and expenses',
        load: () async {
          final ledger = Json.from(await ApiClient.get('$path?page=$page'));
          if (ledger['can_manage'] == true) {
            ledger['members'] = (await club.read()).members;
          }
          return ledger;
        },
        content: (ctx, d, write) {
          final manage = d['can_manage'] == true;
          final trips = {
            for (final t in rows(d['trips']))
              t['ride_id'].toString(): t['title'].toString()
          };
          final members = {
            for (final m
                in (d['members'] as List<ClubMember>? ?? const <ClubMember>[]))
              if (m.status == 'ACCEPTED') m.id: m.name
          };
          return [
            Text('Membership renewals',
                style: Theme.of(ctx).textTheme.titleMedium),
            if (manage)
              TextButton(
                  onPressed: () async {
                    final f = await toolForm(ctx, 'Record renewal', [
                      ToolField('member', 'Member', options: members),
                      const ToolField('due', 'Renewal date (YYYY-MM-DD)'),
                      const ToolField('amount', 'Dues in rupees',
                          keyboard:
                              TextInputType.numberWithOptions(decimal: true))
                    ]);
                    if (f != null) {
                      await write(() {
                        clubDate(f['due']!);
                        return ApiClient.put(
                            "$path/renewals/${f['member']}/${f['due']}",
                            body: {
                              'amount_minor': rupeesToMinor(f['amount']!)
                            });
                      });
                    }
                  },
                  child: const Text('Record renewal')),
            for (final r in rows(d['renewals']))
              ListTile(
                  title: Text(
                      "${r['member_name']} · ${_money(r['amount_minor'])}"),
                  subtitle: Text(
                      "Due ${r['due_date']} · ${r['confirmed_at'] == null ? 'Awaiting payment confirmation' : 'Payment confirmed'}"),
                  trailing: manage &&
                          r['member_id'] != null &&
                          r['confirmed_at'] == null
                      ? TextButton(
                          onPressed: () async {
                            if (await toolForm(
                                    ctx,
                                    "Confirm receipt of ${_money(r['amount_minor'])} from ${r['member_name']}?",
                                    [],
                                    confirm: 'Confirm receipt') !=
                                null) {
                              await write(() => ApiClient.put(
                                  "$path/renewals/${r['member_id']}/${r['due_date']}/confirmation",
                                  body: {'amount_minor': r['amount_minor']}));
                            }
                          },
                          child: const Text('Confirm'))
                      : null),
            const Divider(),
            Text('Shared trip expenses',
                style: Theme.of(ctx).textTheme.titleMedium),
            if (trips.isNotEmpty)
              TextButton(
                  onPressed: () async {
                    final f = await toolForm(ctx, 'Propose expense', [
                      ToolField('ride_id', 'Trip', options: trips),
                      const ToolField('label', 'Expense'),
                      const ToolField('amount', 'Total in rupees',
                          keyboard:
                              TextInputType.numberWithOptions(decimal: true))
                    ]);
                    if (f != null && ctx.mounted) {
                      await write(() {
                        final body = {
                          'ride_id': f['ride_id'],
                          'label': f['label'],
                          'amount_minor': rupeesToMinor(f['amount']!)
                        };
                        return createToolRecord(
                            ctx,
                            '$path/expenses',
                            body,
                            (key) => ApiClient.put('$path/expenses/$key',
                                body: body));
                      });
                    }
                  },
                  child: const Text('Propose a trip expense')),
            for (final e in rows(d['expenses']))
              Card(
                  child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                                "${e['label']} · ${_money(e['amount_minor'])}"),
                            Text(trips[e['ride_id']] ?? 'Trip'),
                            Text(e['closed_at'] == null
                                ? 'Open for riders to join'
                                : 'Final split'),
                            for (final s in rows(e['shares']))
                              Text(
                                  "${s['member_name']} · ${_money(s['amount_minor'])}"),
                            if (e['closed_at'] == null)
                              TextButton(
                                  onPressed: () {
                                    final joined = rows(e['shares'])
                                        .any((s) => s['member_id'] == userId);
                                    final url =
                                        "$path/expenses/${e['id']}/participation";
                                    write(() => joined
                                        ? ApiClient.delete(url)
                                        : ApiClient.put(url));
                                  },
                                  child: Text(rows(e['shares'])
                                          .any((s) => s['member_id'] == userId)
                                      ? 'Leave expense'
                                      : 'Join this expense')),
                            if (e['closed_at'] == null &&
                                e['created_by'] == userId &&
                                rows(e['shares']).isNotEmpty)
                              TextButton(
                                  onPressed: () async {
                                    if (await toolForm(
                                            ctx, 'Finalize these shares?', [],
                                            confirm: 'Finalize') !=
                                        null) {
                                      await write(() => ApiClient.put(
                                          "$path/expenses/${e['id']}/close"));
                                    }
                                  },
                                  child: const Text('Finalize split')),
                          ]))),
            if (page > 0)
              TextButton(
                  onPressed: () => setState(() => page--),
                  child: const Text('Previous ledger page')),
            if (['renewals', 'expenses', 'trips']
                .any((key) => rows(d[key]).length == 25))
              TextButton(
                  onPressed: () => setState(() => page++),
                  child: const Text('More ledger records')),
            OutlinedButton.icon(
                icon: const Icon(Icons.copy),
                label: const Text('Copy ledger as CSV'),
                onPressed: () => write(() async {
                      final account = SecureStorage.sessionGeneration;
                      final data =
                          await ApiClient.get('$path/export?format=json');
                      if (!ctx.mounted ||
                          account != SecureStorage.sessionGeneration ||
                          WidgetsBinding.instance.lifecycleState !=
                              AppLifecycleState.resumed) {
                        return;
                      }
                      await Clipboard.setData(ClipboardData(text: data['csv']));
                      if (ctx.mounted) {
                        ScaffoldMessenger.of(ctx).showSnackBar(
                            const SnackBar(content: Text('CSV copied.')));
                      }
                    })),
          ];
        });
  }
}
