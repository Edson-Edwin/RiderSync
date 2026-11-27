import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../models/ride_model.dart';
import '../../providers/app_providers.dart';
import '../../services/api_service.dart';
import '../../services/chat_service.dart';
import '../../core/errors/exceptions.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_ui.dart';
import 'message_report_dialog.dart';
import '../chat_summary_screen.dart';
import '../../models/chat_summary.dart';

class DiscussionTab extends ConsumerStatefulWidget {
  final RideModel ride;
  final bool canPin;
  final Future<void> Function()? onPermissionChanged;
  const DiscussionTab(
      {super.key,
      required this.ride,
      this.canPin = false,
      this.onPermissionChanged});
  @override
  ConsumerState<DiscussionTab> createState() => _DiscussionTabState();
}

class _DiscussionTabState extends ConsumerState<DiscussionTab>
    with WidgetsBindingObserver {
  final _text = TextEditingController();
  Timer? _timer, _readTimer;
  final _window = ChatMessageWindow();
  final _scroll = ScrollController();
  final _viewport = GlobalKey();
  final Map<String, GlobalKey> _messageKeys = {};
  final Set<String> _readIds = {};
  List<Map<String, dynamic>> get _messages => _window.messages;
  List<dynamic> _riders = [];
  bool _loading = true, _fetching = false, _sending = false, _active = true;
  bool _denied = false, _reading = false, _olderLoading = false;
  String? _error, _sendError, _sendKey, _sendContent;
  bool _pinning = false;
  bool get _visible =>
      mounted &&
      _active &&
      TickerMode.valuesOf(context).enabled &&
      ModalRoute.of(context)?.isCurrent == true;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scroll.addListener(_scheduleRead);
    _load();
    _loadNames();
    _timer = Timer.periodic(const Duration(seconds: 6), (_) {
      if (_active &&
          mounted &&
          TickerMode.valuesOf(context).enabled &&
          ModalRoute.of(context)?.isCurrent == true) {
        _load();
        _scheduleRead();
      }
    });
  }

  Future<void> _loadNames() async {
    try {
      final riders = await ApiService.participants(widget.ride.id);
      if (mounted) setState(() => _riders = riders);
    } catch (_) {}
  }

  bool _accessDenied(Object error) =>
      error is UnauthorizedException ||
      error is ServerException && [403, 404].contains(error.statusCode);

  void _handleError(Object error) {
    if (!mounted) return;
    setState(() {
      _error = friendlyError(error);
      if (_accessDenied(error)) {
        _denied = true;
        _window.reset();
        _messageKeys.clear();
        _readIds.clear();
      }
    });
  }

  Future<void> _load({bool older = false, bool latest = false}) async {
    if (_fetching || (older && _window.before == null)) return;
    final before = older ? _window.before : null;
    setState(() {
      _fetching = true;
      _olderLoading = older;
    });
    try {
      final page = await ChatService.messages(widget.ride.id, before: before);
      if (mounted) {
        setState(() {
          if (latest) _window.reset();
          _window.merge(page, older: older);
          _error = null;
          _denied = false;
          final ids = _messages.map((m) => m['id']?.toString()).toSet();
          _messageKeys.removeWhere((id, _) => !ids.contains(id));
          _readIds.removeWhere((id) => !ids.contains(id));
        });
        if (latest && _scroll.hasClients) _scroll.jumpTo(0);
        WidgetsBinding.instance.addPostFrameCallback((_) => _scheduleRead());
      }
    } catch (error) {
      _handleError(error);
    } finally {
      if (mounted) {
        setState(() {
          _fetching = false;
          _loading = false;
          _olderLoading = false;
        });
      }
    }
  }

  void _scheduleRead() {
    _readTimer?.cancel();
    if (_visible) {
      _readTimer = Timer(const Duration(milliseconds: 200), _markVisibleRead);
    }
  }

  Future<void> _markVisibleRead() async {
    if (!_visible || _reading || _denied) return;
    final user = ref.read(userProfileProvider).valueOrNull;
    if (user == null) return;
    final viewport = _viewport.currentContext?.findRenderObject();
    if (viewport is! RenderBox || !viewport.hasSize) return;
    final viewportBounds = viewport.localToGlobal(Offset.zero) & viewport.size;
    final screenBounds = Offset.zero & MediaQuery.sizeOf(context);
    if (!viewportBounds.overlaps(screenBounds)) return;
    final bounds = viewportBounds.intersect(screenBounds);
    final ids = <String>[];
    for (final message in _messages) {
      final id = message['id']?.toString();
      if (id == null ||
          message['sender_id'] == user.id ||
          message['read_by_me'] == true ||
          _readIds.contains(id)) {
        continue;
      }
      final box = _messageKeys[id]?.currentContext?.findRenderObject();
      if (box is RenderBox &&
          box.hasSize &&
          bounds.overlaps(box.localToGlobal(Offset.zero) & box.size)) {
        ids.add(id);
      }
      if (ids.length == 100) break;
    }
    if (ids.isEmpty) return;
    _reading = true;
    try {
      await ChatService.read(widget.ride.id, ids);
      if (mounted) _readIds.addAll(ids);
    } catch (error) {
      if (_accessDenied(error)) _handleError(error);
    } finally {
      _reading = false;
    }
  }

  Future<void> _send() async {
    final text = _text.text.trim();
    if (text.isEmpty || _sending || _denied) return;
    if (utf8.encode(text).length > 2048) {
      setState(() => _sendError = 'Please shorten your message.');
      return;
    }
    setState(() {
      _sending = true;
      _sendError = null;
    });
    try {
      if (_sendContent != text || _sendKey == null) {
        _sendContent = text;
        _sendKey = ChatService.newSendKey();
      }
      await ChatService.send(widget.ride.id, text, _sendKey!);
      _sendKey = null;
      _sendContent = null;
      if (!mounted) return;
      // A rider may already be typing the next message while this sends.
      if (_text.text.trim() == text) _text.clear();
      await _load();
    } catch (e) {
      if (_accessDenied(e)) _handleError(e);
      if (mounted) setState(() => _sendError = friendlyError(e));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _pin(Map<String, dynamic> message) async {
    if (_pinning || !widget.canPin) return;
    setState(() => _pinning = true);
    try {
      await ChatService.pin(
          widget.ride.id, message['id'], message['pinned'] != true);
      if (mounted) await _load();
    } catch (e) {
      if (mounted) {
        showMessage(context, e);
        await widget.onPermissionChanged?.call();
      }
    } finally {
      if (mounted) setState(() => _pinning = false);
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
    if (_visible) {
      _load();
      _scheduleRead();
    } else {
      _readTimer?.cancel();
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _readTimer?.cancel();
    _scroll.dispose();
    _text.dispose();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(userProfileProvider).valueOrNull;
    WidgetsBinding.instance.addPostFrameCallback((_) => _scheduleRead());
    return Column(children: [
      if (!_denied)
        Align(
            alignment: Alignment.centerRight,
            child: TextButton.icon(
                icon: const Icon(Icons.summarize_outlined),
                label: const Text('Summarize chat'),
                onPressed: () => Navigator.push(
                    context,
                    MaterialPageRoute(
                        builder: (_) => ChatSummaryScreen(
                            rideId: widget.ride.id,
                            initialScope: SummaryScope.recent))))),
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
      if (_window.browsingHistory)
        TextButton.icon(
            onPressed: _fetching ? null : () => _load(latest: true),
            icon: const Icon(Icons.arrow_downward),
            label: const Text('Back to latest messages')),
      Expanded(
          key: _viewport,
          child: _loading
              ? const LoadingPanel()
              : _messages.isEmpty
                  ? SingleChildScrollView(
                      child: StatePanel(
                          icon: _denied
                              ? Icons.lock_outline
                              : Icons.chat_bubble_outline,
                          title: _denied
                              ? 'Ride chat is unavailable'
                              : 'Start the conversation',
                          message: _denied
                              ? 'You need an active ride membership to use this chat.'
                              : 'Say hello or agree on a meeting point.'))
                  : ListView.builder(
                      controller: _scroll,
                      reverse: true,
                      padding: const EdgeInsets.all(20),
                      itemCount: _messages.length +
                          (_window.hasMore && _window.before != null ? 1 : 0),
                      itemBuilder: (context, index) {
                        if (index == _messages.length) {
                          return TextButton(
                              onPressed:
                                  _fetching ? null : () => _load(older: true),
                              child: Text(_olderLoading
                                  ? 'Loading earlier messages…'
                                  : 'Load earlier messages'));
                        }
                        final message = _messages[_messages.length - index - 1];
                        final mine = message['sender_id'] == user?.id;
                        final id = message['id']?.toString();
                        return Align(
                            key: id == null
                                ? null
                                : _messageKeys.putIfAbsent(
                                    id, () => GlobalKey()),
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
                                        Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              Flexible(
                                                  child: Text(
                                                      _name(
                                                          message['sender_id']),
                                                      style: const TextStyle(
                                                          fontWeight:
                                                              FontWeight.w700,
                                                          fontSize: 11,
                                                          color: AppTheme
                                                              .primaryTeal))),
                                              if (id != null && user != null)
                                                IconButton(
                                                    tooltip: 'Report message',
                                                    icon: const Icon(
                                                        Icons.flag_outlined,
                                                        size: 20),
                                                    onPressed: () => showDialog<
                                                            void>(
                                                        context: context,
                                                        barrierDismissible:
                                                            false,
                                                        builder: (_) =>
                                                            MessageReportDialog(
                                                                messageId:
                                                                    id))),
                                            ]),
                                      if (message['pinned'] == true)
                                        const Text('Pinned announcement',
                                            style: TextStyle(
                                                fontWeight: FontWeight.bold)),
                                      Text(message['content'],
                                          style: TextStyle(
                                              color: mine
                                                  ? Colors.white
                                                  : AppTheme.ink)),
                                      if (widget.canPin && id != null)
                                        TextButton(
                                            onPressed: _pinning
                                                ? null
                                                : () => _pin(message),
                                            child: Text(
                                                message['pinned'] == true
                                                    ? 'Unpin announcement'
                                                    : 'Pin announcement',
                                                style: TextStyle(
                                                    color: mine
                                                        ? Colors.white
                                                        : AppTheme
                                                            .primaryTeal))),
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
      if (_sendError != null)
        Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            child: Semantics(
                liveRegion: true,
                child: Text('Message not sent. $_sendError',
                    style: TextStyle(
                        color: Theme.of(context).colorScheme.error)))),
      Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Expanded(
                child: TextField(
                    controller: _text,
                    enabled: !_denied,
                    minLines: 1,
                    maxLines: 4,
                    maxLength: 1000,
                    decoration: const InputDecoration(
                        hintText: 'Message your group', counterText: ''),
                    onSubmitted: (_) => _send())),
            const SizedBox(width: 8),
            IconButton.filled(
                tooltip: 'Send message',
                onPressed: _sending || _denied ? null : _send,
                style: _sending
                    ? IconButton.styleFrom(
                        disabledBackgroundColor:
                            Theme.of(context).colorScheme.primary)
                    : null,
                icon: _sending
                    ? SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Theme.of(context).colorScheme.onPrimary))
                    : const Icon(Icons.arrow_upward))
          ])),
    ]);
  }
}
