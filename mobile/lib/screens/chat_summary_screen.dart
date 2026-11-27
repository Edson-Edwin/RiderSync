import 'dart:async';
import 'package:flutter/material.dart';
import '../core/storage/secure_storage.dart';
import '../models/chat_summary.dart';
import '../services/chat_service.dart';
import '../widgets/app_ui.dart';

class ChatSummaryScreen extends StatefulWidget {
  final String rideId;
  final SummaryScope initialScope;
  const ChatSummaryScreen(
      {super.key, required this.rideId, required this.initialScope});
  @override
  State<ChatSummaryScreen> createState() => _ChatSummaryScreenState();
}

class _ChatSummaryScreenState extends State<ChatSummaryScreen>
    with WidgetsBindingObserver {
  late SummaryScope _scope;
  late final StreamSubscription<int> _session;
  final _account = SecureStorage.sessionGeneration;
  ChatSummary? _summary;
  String? _error;
  Timer? _refresh;
  int _request = 0;
  bool _active = true;

  @override
  void initState() {
    super.initState();
    _scope = widget.initialScope;
    WidgetsBinding.instance.addObserver(this);
    _session = SecureStorage.sessionChanges.listen((generation) {
      if (mounted && generation != _account) _clear();
    });
    _load();
  }

  void _clear() {
    _request++;
    _refresh?.cancel();
    setState(() {
      _summary = null;
      _error = null;
    });
  }

  Future<void> _load() async {
    _refresh?.cancel();
    if (!_active || _account != SecureStorage.sessionGeneration) return;
    final request = ++_request;
    try {
      final result = await ChatService.summary(widget.rideId, _scope, _account,
          previous: _summary);
      if (!mounted ||
          request != _request ||
          _account != SecureStorage.sessionGeneration) {
        return;
      }
      if (!identical(_summary, result)) {
        setState(() {
          _summary = result;
          _error = null;
        });
      }
      _refresh = Timer(const Duration(seconds: 10), _load);
    } catch (error) {
      if (mounted &&
          request == _request &&
          _account == SecureStorage.sessionGeneration) {
        setState(() {
          _error = error is TypeError
              ? 'The chat service returned an unreadable summary.'
              : friendlyError(error);
          _summary = null;
        });
      }
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    _clear();
    if (_active) _load();
  }

  @override
  void dispose() {
    _session.cancel();
    _refresh?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final summary = _summary;
    return Scaffold(
        appBar: AppBar(title: const Text('Chat summary')),
        body: SafeArea(
            child: ListView(padding: const EdgeInsets.all(16), children: [
          Wrap(spacing: 8, children: [
            for (final scope in SummaryScope.values)
              ChoiceChip(
                  label: Text(scope == SummaryScope.recent
                      ? 'Recent messages'
                      : 'Unread messages'),
                  selected: _scope == scope,
                  onSelected: (_) {
                    if (_scope == scope) return;
                    _scope = scope;
                    _clear();
                    _load();
                  }),
          ]),
          const SizedBox(height: 12),
          if (_account != SecureStorage.sessionGeneration)
            const Text('Reopen chat from the current account.')
          else if (_error != null)
            StatePanel(
                title: 'Couldn’t load summary',
                message: _error!,
                onAction: _load)
          else if (summary == null)
            const LinearProgressIndicator(semanticsLabel: 'Loading summary')
          else if (summary.verification == 'FAIL')
            const Text(
                'The summary could not be verified. Review the original conversation.')
          else if (summary.messageCount == 0)
            Text(_scope == SummaryScope.unread
                ? 'No unread messages.'
                : 'No messages to summarize.')
          else ...[
            Text(
                '${summary.messageCount} ${_scope.name} ${summary.messageCount == 1 ? 'message' : 'messages'} reviewed'),
            if (summary.verification == 'NEEDS_REVIEW')
              const Text(
                  'Some details are uncertain. Check the cited messages.'),
            if (summary.highlights.isEmpty && summary.tasks.isEmpty)
              const Text(
                  'No supported updates or tasks were found in these messages.'),
            for (final section in {
              'Important updates': summary.highlights,
              'Tasks': summary.tasks
            }.entries)
              if (section.value.isNotEmpty) ...[
                const SizedBox(height: 16),
                Text(section.key,
                    style: Theme.of(context).textTheme.titleLarge),
                for (final item in section.value)
                  ExpansionTile(
                    key: ValueKey((
                      section.key,
                      _scope,
                      item.label,
                      item.text,
                      section.value.indexOf(item)
                    )),
                    title: Text(item.text),
                    subtitle: Text(item.label),
                    children: [
                      for (final source in item.sources)
                        ListTile(
                            title: Text(source.sender),
                            subtitle: Text(source.text))
                    ],
                  ),
              ]
          ]
        ])));
  }
}
