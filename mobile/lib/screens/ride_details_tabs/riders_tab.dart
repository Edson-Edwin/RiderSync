import 'package:flutter/material.dart';
import '../../models/ride_model.dart';
import '../../services/api_service.dart';
import '../../core/network/api_client.dart';
import '../../widgets/app_ui.dart';
import '../../theme/app_theme.dart';

class RidersTab extends StatefulWidget {
  final RideModel ride;
  final bool isMember, isOwner;
  const RidersTab(
      {super.key,
      required this.ride,
      this.isMember = false,
      this.isOwner = false});
  @override
  State<RidersTab> createState() => _RidersTabState();
}

class _RidersTabState extends State<RidersTab> {
  late Future<List<dynamic>> _future = ApiService.participants(widget.ride.id);
  void _reload() => setState(() {
        _future = ApiService.participants(widget.ride.id);
      });
  Future<void> _invite() async {
    final email = await showDialog<String>(
        context: context, builder: (_) => const _InviteDialog());
    if (email == null) return;
    try {
      await ApiClient.post('/rides/${widget.ride.id}/invite',
          body: {'email': email});
      if (mounted) {
        showMessage(context, 'Invitation sent');
        _reload();
      }
    } catch (e) {
      if (mounted) showMessage(context, e);
    }
  }

  @override
  Widget build(BuildContext context) => Column(children: [
        Padding(
            padding: const EdgeInsets.fromLTRB(24, 16, 16, 0),
            child: Row(children: [
              Expanded(
                  child: Text('Your riding crew',
                      style: Theme.of(context).textTheme.titleLarge)),
              IconButton(
                  tooltip: 'Refresh riders',
                  onPressed: _reload,
                  icon: const Icon(Icons.refresh))
            ])),
        if (widget.isOwner)
          Padding(
              padding: const EdgeInsets.symmetric(horizontal: 24),
              child: OutlinedButton.icon(
                  onPressed: _invite,
                  icon: const Icon(Icons.person_add_outlined),
                  label: const Text('Invite a rider'))),
        Expanded(
            child: FutureBuilder<List<dynamic>>(
                future: _future,
                builder: (context, snap) {
                  if (snap.connectionState != ConnectionState.done) {
                    return const LoadingPanel();
                  }
                  if (snap.hasError) {
                    return SingleChildScrollView(
                        child: StatePanel(
                            title: 'Riders unavailable',
                            message: friendlyError(snap.error!),
                            onAction: _reload));
                  }
                  final people = snap.data ?? [];
                  if (people.isEmpty) {
                    return const StatePanel(
                        title: 'The crew starts here',
                        message: 'Riders appear here once they join.');
                  }
                  return ListView.separated(
                      padding: const EdgeInsets.all(24),
                      itemCount: people.length,
                      separatorBuilder: (_, __) => const Divider(),
                      itemBuilder: (_, i) {
                        final p = people[i];
                        final rawName =
                            (p['full_name'] as String? ?? '').trim();
                        final name = rawName.isEmpty ? 'Rider' : rawName;
                        return ListTile(
                            contentPadding: EdgeInsets.zero,
                            leading: CircleAvatar(
                                backgroundColor: AppTheme.lightTeal,
                                child:
                                    Text(name.characters.first.toUpperCase())),
                            title: Text(name),
                            subtitle: Text(p['role'] == 'CREATOR' ||
                                    p['role'] == 'ORGANIZER'
                                ? 'Organizer'
                                : 'Rider'),
                            trailing: StatusPill(
                                (p['status'] ?? '').toString().toLowerCase()));
                      });
                })),
      ]);
}

class _InviteDialog extends StatefulWidget {
  const _InviteDialog();
  @override
  State<_InviteDialog> createState() => _InviteDialogState();
}

class _InviteDialogState extends State<_InviteDialog> {
  final _text = TextEditingController();
  final _form = GlobalKey<FormState>();
  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
          title: const Text('Invite a rider'),
          content: Form(
              key: _form,
              child: TextFormField(
                  controller: _text,
                  keyboardType: TextInputType.emailAddress,
                  decoration:
                      const InputDecoration(labelText: 'Their email address'),
                  validator: (s) =>
                      s?.contains('@') == true ? null : 'Enter a valid email')),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('Cancel')),
            FilledButton(
                onPressed: () {
                  if (_form.currentState!.validate()) {
                    Navigator.pop(context, _text.text.trim());
                  }
                },
                child: const Text('Invite'))
          ]);
}
