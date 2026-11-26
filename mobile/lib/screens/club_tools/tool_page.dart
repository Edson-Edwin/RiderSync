import 'dart:async';
import 'package:flutter/material.dart';
import 'dart:convert';
import '../../core/network/request_id.dart';
import '../../widgets/app_ui.dart' show friendlyError;
import '../../core/storage/secure_storage.dart';

final toolRouteObserver = RouteObserver<PageRoute<dynamic>>();

typedef Json = Map<String, dynamic>;
typedef ToolWrite = Future<void> Function(Future<dynamic> Function() action);
List<Json> rows(dynamic value) =>
    (value as List? ?? []).map((v) => Json.from(v as Map)).toList();
String readable(dynamic value) =>
    value.toString().toLowerCase().replaceAll('_', ' ');

/// Private data only lives in the foreground, in the account that opened this page.
class ToolPage extends StatefulWidget {
  final String title;
  final Future<Json> Function() load;
  final List<Widget> Function(BuildContext, Json, ToolWrite) content;
  const ToolPage(
      {super.key,
      required this.title,
      required this.load,
      required this.content});
  @override
  State<ToolPage> createState() => _ToolPageState();
}

class _ToolPageState extends State<ToolPage>
    with WidgetsBindingObserver, RouteAware {
  final account = SecureStorage.sessionGeneration;
  Json? data;
  String? lastSubmission, submissionId;
  String? error;
  int generation = 0;
  int? loadingGeneration;
  bool covered = false;
  PageRoute<dynamic>? observed;
  VoidCallback? closeForm;
  bool active = true, writing = false;
  late final StreamSubscription<int> session;
  late final Timer timer;
  bool get live =>
      mounted &&
      active &&
      !covered &&
      SecureStorage.sessionGeneration == account;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    session = SecureStorage.sessionChanges.listen((_) {
      if (mounted) clear();
    });
    timer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (live && !writing) refresh();
    });
    refresh();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final route = ModalRoute.of(context);
    if (route is PageRoute && route != observed) {
      toolRouteObserver.unsubscribe(this);
      observed = route;
      toolRouteObserver.subscribe(this, route);
    }
  }

  @override
  void didPushNext() {
    covered = true;
    clear();
  }

  @override
  void didPopNext() {
    covered = false;
    if (live) refresh();
  }

  void clear() {
    closeForm?.call();
    ++generation;
    lastSubmission = submissionId = null;
    setState(() {
      data = null;
      error = null;
      writing = false;
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    active = state == AppLifecycleState.resumed;
    clear();
    if (live) refresh();
  }

  Future<void> refresh({String? message}) async {
    if (!live || loadingGeneration == generation) return;
    final revision = ++generation;
    loadingGeneration = revision;
    try {
      final result = await widget.load();
      if (live && revision == generation) {
        setState(() {
          data = result;
          error = message;
        });
      }
    } catch (e) {
      if (live && revision == generation) {
        closeForm?.call();
        setState(() {
          data = null;
          error = friendlyError(e);
        });
      }
    } finally {
      if (loadingGeneration == revision) loadingGeneration = null;
    }
  }

  Future<void> create(String collection, Json body,
      Future<dynamic> Function(String id) submit) async {
    if (!live) return;
    final signature = jsonEncode([collection, body]);
    if (signature != lastSubmission) {
      lastSubmission = signature;
      submissionId = newRequestId();
    }
    await submit(submissionId!);
    lastSubmission = submissionId = null;
  }

  Future<void> write(Future<dynamic> Function() action) async {
    if (!live || writing) return;
    ++generation;
    setState(() {
      writing = true;
      error = null;
    });
    String? message;
    try {
      await action();
    } catch (e) {
      message = friendlyError(e);
    }
    if (live) {
      await refresh(message: message);
      if (live) setState(() => writing = false);
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    toolRouteObserver.unsubscribe(this);
    timer.cancel();
    session.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: Text(widget.title), actions: [
        IconButton(
            tooltip: 'Refresh',
            onPressed: live && !writing ? refresh : null,
            icon: const Icon(Icons.refresh))
      ]),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Column(children: [
          if (account != SecureStorage.sessionGeneration)
            const Text('Reopen this page with your current account.'),
          if (live && (writing || (data == null && error == null)))
            const LinearProgressIndicator(),
          if (live && error != null) Text(error!, semanticsLabel: error),
        ]),
        if (live && data != null)
          IgnorePointer(
              ignoring: writing,
              child: Builder(
                  builder: (inner) => Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: widget.content(inner, data!, write)))),
      ]));
}

Future<void> createToolRecord(BuildContext context, String collection,
    Json body, Future<dynamic> Function(String id) submit) async {
  final page = context.findAncestorStateOfType<_ToolPageState>();
  if (page != null) await page.create(collection, body, submit);
}

class ToolField {
  final String keyName, label, initial;
  final Map<String, String>? options;
  final bool optional, multiline;
  final TextInputType? keyboard;
  const ToolField(this.keyName, this.label,
      {this.initial = '',
      this.options,
      this.optional = false,
      this.multiline = false,
      this.keyboard});
}

Future<Map<String, String>?> toolForm(
    BuildContext context, String title, List<ToolField> fields,
    {String confirm = 'Save'}) async {
  final account = SecureStorage.sessionGeneration;
  final key = GlobalKey<FormState>();
  final values = {for (final f in fields) f.keyName: f.initial};
  final navigator = Navigator.of(context, rootNavigator: true);
  final route = DialogRoute<Map<String, String>>(
      context: context,
      builder: (ctx) => AlertDialog(
              title: Text(title),
              scrollable: true,
              content: Form(
                  key: key,
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    for (final f in fields)
                      Padding(
                          padding: const EdgeInsets.only(bottom: 12),
                          child: f.options == null
                              ? TextFormField(
                                  initialValue: f.initial,
                                  keyboardType: f.keyboard,
                                  maxLines: f.multiline ? 3 : 1,
                                  decoration:
                                      InputDecoration(labelText: f.label),
                                  onChanged: (v) =>
                                      values[f.keyName] = v.trim(),
                                  validator: (v) =>
                                      !f.optional && (v ?? '').trim().isEmpty
                                          ? 'Required'
                                          : null)
                              : DropdownButtonFormField<String>(
                                  isExpanded: true,
                                  initialValue:
                                      f.options!.containsKey(f.initial)
                                          ? f.initial
                                          : null,
                                  decoration:
                                      InputDecoration(labelText: f.label),
                                  items: [
                                    for (final e in f.options!.entries)
                                      DropdownMenuItem(
                                          value: e.key,
                                          child: Text(e.value,
                                              overflow: TextOverflow.ellipsis))
                                  ],
                                  onChanged: (v) => values[f.keyName] = v ?? '',
                                  validator: (v) =>
                                      !f.optional && (v ?? '').isEmpty
                                          ? 'Choose an option'
                                          : null))
                  ])),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(ctx),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () {
                      if (key.currentState!.validate()) {
                        Navigator.pop(ctx, values);
                      }
                    },
                    child: Text(confirm))
              ]));
  void dismiss() {
    if (!route.isActive || !navigator.mounted) return;
    // Close open dropdowns before discarding the private form underneath.
    navigator.popUntil((candidate) => candidate == route);
    navigator.removeRoute(route);
  }

  final page = context.findAncestorStateOfType<_ToolPageState>();
  page?.closeForm = dismiss;
  final listener = AppLifecycleListener(onStateChange: (state) {
    if (state != AppLifecycleState.resumed) dismiss();
  });
  final subscription = SecureStorage.sessionChanges.listen((_) => dismiss());
  try {
    final result = await navigator.push(route);
    return context.mounted && account == SecureStorage.sessionGeneration
        ? result
        : null;
  } finally {
    if (page?.closeForm == dismiss) page?.closeForm = null;
    listener.dispose();
    unawaited(subscription.cancel());
  }
}
