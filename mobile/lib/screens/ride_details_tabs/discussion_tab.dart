import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../models/ride_model.dart';
import '../../providers/app_providers.dart';
import '../../services/api_service.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_ui.dart';

class DiscussionTab extends ConsumerStatefulWidget {
  final RideModel ride;
  const DiscussionTab({super.key, required this.ride});
  @override
  ConsumerState<DiscussionTab> createState() => _DiscussionTabState();
}

class _DiscussionTabState extends ConsumerState<DiscussionTab>
    with WidgetsBindingObserver {
  final _text = TextEditingController();
  Timer? _timer;
  List<dynamic> _messages = [], _riders = [];
  bool _loading = true, _fetching = false, _sending = false, _active = true;
  String? _error;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    _loadNames();
    _timer = Timer.periodic(const Duration(seconds: 6), (_) {
      if (_active &&
          mounted &&
          TickerMode.valuesOf(context).enabled &&
          ModalRoute.of(context)?.isCurrent == true) {
        _load();
      }
    });
  }

  Future<void> _loadNames() async {
    try {
      final riders = await ApiService.participants(widget.ride.id);
      if (mounted) setState(() => _riders = riders);
    } catch (_) {}
  }

  Future<void> _load() async {
    if (_fetching) return;
    _fetching = true;
    try {
      final messages = await ApiService.messages(widget.ride.id);
      if (mounted) {
        setState(() {
          _messages = messages;
          _error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      _fetching = false;
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _send() async {
    final text = _text.text.trim();
    if (text.isEmpty || _sending) return;
    if (utf8.encode(text).length > 2048) {
      showMessage(context, 'Please shorten your message.');
      return;
    }
    setState(() => _sending = true);
    try {
      await ApiService.sendMessage(widget.ride.id, text);
      if (!mounted) return;
      // A rider may already be typing the next message while this sends.
      if (_text.text.trim() == text) _text.clear();
      await _load();
    } catch (e) {
      if (mounted) showMessage(context, e);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  String _name(String id) {
    for (final r in _riders) {
      if (r['user_id'] == id) return r['full_name'] ?? 'Rider';
    }
    return 'Rider';
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
  }

  @override
  void dispose() {
    _timer?.cancel();
    _text.dispose();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(userProfileProvider).valueOrNull;
    return Column(children: [
      if (_error != null)
        Padding(
            padding: const EdgeInsets.all(12),
            child: Row(children: [
              Expanded(
                  child: Text(_error!,
                      style: const TextStyle(
                          color: AppTheme.accentCrimson, fontSize: 12))),
              IconButton(
                  tooltip: 'Retry loading messages',
                  onPressed: _load,
                  icon: const Icon(Icons.refresh))
            ])),
      Expanded(
          child: _loading
              ? const LoadingPanel()
              : _messages.isEmpty
                  ? const SingleChildScrollView(
                      child: StatePanel(
                          icon: Icons.chat_bubble_outline,
                          title: 'Start the conversation',
                          message: 'Say hello or agree on a meeting point.'))
                  : ListView.builder(
                      reverse: true,
                      padding: const EdgeInsets.all(20),
                      itemCount: _messages.length,
                      itemBuilder: (context, index) {
                        final message = _messages[_messages.length - index - 1];
                        final mine = message['sender_id'] == user?.id;
                        return Align(
                            alignment: mine
                                ? Alignment.centerRight
                                : Alignment.centerLeft,
                            child: Container(
                                constraints: BoxConstraints(
                                    maxWidth:
                                        MediaQuery.sizeOf(context).width * .76),
                                margin: const EdgeInsets.only(bottom: 12),
                                padding: const EdgeInsets.all(14),
                                decoration: BoxDecoration(
                                    color: mine
                                        ? AppTheme.primaryTeal
                                        : Colors.white,
                                    borderRadius: BorderRadius.circular(18)),
                                child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      if (!mine)
                                        Padding(
                                            padding: const EdgeInsets.only(
                                                bottom: 6),
                                            child: Text(
                                                _name(message['sender_id']),
                                                style: const TextStyle(
                                                    fontWeight: FontWeight.w700,
                                                    fontSize: 11,
                                                    color:
                                                        AppTheme.primaryTeal))),
                                      Text(message['content'],
                                          style: TextStyle(
                                              color: mine
                                                  ? Colors.white
                                                  : AppTheme.ink)),
                                      const SizedBox(height: 5),
                                      Text(
                                          shortDate(DateTime.tryParse(
                                              message['timestamp'] ?? '')),
                                          style: TextStyle(
                                              fontSize: 10,
                                              color: mine
                                                  ? Colors.white70
                                                  : AppTheme.muted))
                                    ])));
                      })),
      Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Expanded(
                child: TextField(
                    controller: _text,
                    minLines: 1,
                    maxLines: 4,
                    maxLength: 1000,
                    decoration: const InputDecoration(
                        hintText: 'Message your group', counterText: ''),
                    onSubmitted: (_) => _send())),
            const SizedBox(width: 8),
            IconButton.filled(
                tooltip: 'Send message',
                onPressed: _sending ? null : _send,
                icon: _sending
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2))
                    : const Icon(Icons.arrow_upward))
          ])),
    ]);
  }
}
