import 'dart:async';
import 'package:flutter/material.dart';
import '../core/network/api_client.dart';
import '../models/ride_model.dart';
import '../widgets/app_ui.dart';
import 'ride_details_tabs/discussion_tab.dart';
import 'chat_summary_screen.dart';
import '../models/chat_summary.dart';

class MessagesScreen extends StatefulWidget {
  const MessagesScreen({super.key});
  @override
  State<MessagesScreen> createState() => _MessagesScreenState();
}

class _MessagesScreenState extends State<MessagesScreen>
    with WidgetsBindingObserver {
  final _search = TextEditingController();
  final List<Map<String, dynamic>> _groups = [];
  Timer? _timer;
  bool _loading = true,
      _fetching = false,
      _hasMore = false,
      _unread = false,
      _active = true;
  int _page = 0;
  String? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    _timer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (_active &&
          _page == 0 &&
          mounted &&
          ModalRoute.of(context)?.isCurrent == true) {
        _load();
      }
    });
  }

  Future<void> _load({bool more = false}) async {
    if (_fetching) return;
    setState(() => _fetching = true);
    final next = more ? _page + 1 : 0;
    try {
      final data = await ApiClient.get('/chat/conversations?page=$next');
      if (data is! Map ||
          data['version'] != 1 ||
          data['conversations'] is! List) {
        throw Exception('Messages are being updated. Please try again.');
      }
      final groups = (data['conversations'] as List).map((item) {
        if (item is! Map ||
            item['ride_id'] is! String ||
            (item['ride_id'] as String).isEmpty ||
            item['unread_count'] is! int ||
            (item['unread_count'] as int) < 0 ||
            (item['last_message'] != null && item['last_message'] is! Map)) {
          throw Exception('Messages could not be loaded. Please try again.');
        }
        return Map<String, dynamic>.from(item);
      }).toList();
      if (!mounted) return;
      setState(() {
        if (!more) _groups.clear();
        for (final group in groups) {
          _groups.removeWhere((old) => old['ride_id'] == group['ride_id']);
          _groups.add(group);
        }
        _page = next;
        _hasMore = data['has_more'] == true;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) {
        setState(() {
          _loading = false;
          _fetching = false;
        });
      }
    }
  }

  Future<void> _open(Map<String, dynamic> group) async {
    final ride = RideModel(
        id: group['ride_id'],
        title: group['title']?.toString() ?? 'Ride group',
        creatorId: '');
    await Navigator.push(
        context,
        MaterialPageRoute(
            builder: (_) => Scaffold(
                appBar: AppBar(title: Text(ride.title)),
                body: DiscussionTab(ride: ride))));
    if (mounted) await _load();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    if (_active &&
        _page == 0 &&
        mounted &&
        ModalRoute.of(context)?.isCurrent == true) {
      _load();
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _search.dispose();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final needle = _search.text.trim().toLowerCase();
    final filtered = _groups
        .where((g) =>
            (!_unread || g['unread_count'] > 0) &&
            '${g['title']} ${g['last_message']?['content'] ?? ''}'
                .toLowerCase()
                .contains(needle))
        .toList();
    return Scaffold(
        appBar: AppBar(title: const Text('Messages'), actions: [
          IconButton(
              tooltip: 'Refresh messages',
              onPressed: _fetching ? null : () => _load(),
              icon: const Icon(Icons.refresh))
        ]),
        body: RefreshIndicator(
            onRefresh: _load,
            child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.all(24),
                children: [
                  Text('Your ride groups',
                      style: Theme.of(context).textTheme.headlineMedium),
                  const SizedBox(height: 8),
                  const Text('All your group conversations in one place.'),
                  const SizedBox(height: 20),
                  TextField(
                      controller: _search,
                      onChanged: (_) => setState(() {}),
                      decoration: const InputDecoration(
                          labelText: 'Search loaded groups',
                          prefixIcon: Icon(Icons.search))),
                  const SizedBox(height: 8),
                  Align(
                      alignment: Alignment.centerLeft,
                      child: FilterChip(
                          label: const Text('Unread'),
                          selected: _unread,
                          onSelected: (value) =>
                              setState(() => _unread = value))),
                  if (_loading) const LoadingPanel(),
                  if (_error != null)
                    StatePanel(
                        title: 'Couldn’t load messages',
                        message: _error!,
                        onAction: () => _load()),
                  if (!_loading && _error == null && filtered.isEmpty)
                    StatePanel(
                        icon: Icons.forum_outlined,
                        title: needle.isNotEmpty || _unread
                            ? 'No matching conversations'
                            : 'Your conversations start here',
                        message: needle.isNotEmpty || _unread
                            ? 'Try another search or turn off the unread filter.'
                            : 'Join or create a ride to chat with its riders.'),
                  for (final group in filtered)
                    Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Card(
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                              ListTile(
                                  contentPadding: const EdgeInsets.all(16),
                                  leading: const Icon(Icons.forum_outlined),
                                  title: Text(group['title']?.toString() ??
                                      'Ride group'),
                                  subtitle: Text(
                                      group['last_message'] == null
                                          ? 'Start the conversation.'
                                          : '${group['last_message']['sender_name'] ?? 'Rider'}: ${group['last_message']['content'] ?? ''}',
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis),
                                  trailing: group['unread_count'] > 0
                                      ? Semantics(
                                          label:
                                              '${group['unread_count']} unread messages',
                                          child: StatusPill(
                                              group['unread_count'] > 99
                                                  ? '99+'
                                                  : '${group['unread_count']}'))
                                      : const Icon(Icons.chevron_right),
                                  onTap: () => _open(group)),
                              Align(
                                  alignment: Alignment.centerRight,
                                  child: TextButton.icon(
                                      icon:
                                          const Icon(Icons.summarize_outlined),
                                      label: Text(group['unread_count'] > 0
                                          ? 'Summarize unread'
                                          : 'Summarize chat'),
                                      onPressed: () => Navigator.push(
                                          context,
                                          MaterialPageRoute(
                                              builder: (_) => ChatSummaryScreen(
                                                  rideId: group['ride_id'],
                                                  initialScope:
                                                      group['unread_count'] > 0
                                                          ? SummaryScope.unread
                                                          : SummaryScope
                                                              .recent))))),
                            ]))),
                  if (_hasMore)
                    OutlinedButton(
                        onPressed: _fetching ? null : () => _load(more: true),
                        child: Text(_fetching
                            ? 'Loading groups…'
                            : 'Load more groups')),
                ])));
  }
}
