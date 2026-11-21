import 'dart:async';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../services/rental_handover_service.dart';
import '../core/storage/secure_storage.dart';
import '../widgets/app_ui.dart';
import '../widgets/rental_booking_summary.dart';

class RentalHandoverScreen extends StatefulWidget {
  final String bookingId;
  const RentalHandoverScreen({super.key, required this.bookingId});
  @override
  State<RentalHandoverScreen> createState() => _HandoverState();
}

// Keep only the routes opened by this record. Expiry or an account change can
// then dismiss its private dialogs and editor without popping unrelated pages.
class _EvidenceViews {
  final int session = SecureStorage.sessionGeneration;
  final _routes = <Route<dynamic>>{};
  DateTime? until;
  bool closed = false;
  bool get currentSession => session == SecureStorage.sessionGeneration;
  bool get open =>
      !closed && currentSession && (until?.isAfter(DateTime.now()) ?? true);

  Future<T?> push<T>(BuildContext context, Route<T> route) async {
    if (!open || !context.mounted) return null;
    _routes.add(route);
    try {
      return await Navigator.of(context).push(route);
    } finally {
      _routes.remove(route);
    }
  }

  Future<T?> dialog<T>(BuildContext context, WidgetBuilder builder,
          {bool dismissible = true}) =>
      push(
          context,
          DialogRoute<T>(
              context: context,
              builder: builder,
              barrierDismissible: dismissible));

  void dismiss() {
    closed = true;
    for (final route in _routes.toList().reversed) {
      if (route.isActive) route.navigator?.removeRoute(route);
    }
  }
}

class _HandoverState extends State<RentalHandoverScreen>
    with WidgetsBindingObserver {
  late final api = RentalHandoverService(widget.bookingId);
  final views = _EvidenceViews();
  late Future<Map<String, dynamic>> record = load();
  late final StreamSubscription<int> sessionChanges;
  Timer? expiry;
  int request = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    sessionChanges = SecureStorage.sessionChanges.listen((_) {
      if (mounted && !views.currentSession) {
        expiry?.cancel();
        request++;
        views.dismiss();
        setState(() {
          record = Future.value(const {'evidenceExpired': true});
        });
      }
    });
  }

  void deadlineReached() {
    if (!mounted || !views.currentSession) return;
    views.dismiss();
    refresh();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !views.closed && !views.open)
      deadlineReached();
  }

  Future<Map<String, dynamic>> load() async {
    final sequence = ++request;
    final data = await api.read();
    if (!mounted || sequence != request || !views.currentSession)
      return const {'evidenceExpired': true};
    expiry?.cancel();
    final end = DateTime.tryParse(data['expiresAt'] as String? ?? '');
    views.until = end;
    if (data['evidenceExpired'] == true ||
        (end != null && !end.isAfter(DateTime.now()))) {
      views.dismiss();
      return {
        ...data,
        'evidenceExpired': true,
        'revisions': [],
        'dispute': null,
        'previousDisputes': []
      };
    }
    views.closed = false;
    if (end != null)
      expiry = Timer(end.difference(DateTime.now()), deadlineReached);
    return data;
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    sessionChanges.cancel();
    expiry?.cancel();
    views.closed = true;
    super.dispose();
  }

  bool busy = false;
  String? error;
  void refresh() => setState(() {
        record = load();
        error = null;
      });

  Future<void> action(Future<void> Function() work) async {
    if (busy || !views.open) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await work();
      if (mounted) refresh();
    } catch (e) {
      if (mounted) setState(() => error = friendlyError(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> inspect(String stage, String id) async {
    try {
      await _showConditionPhoto(context, views, api.photo(stage, id));
    } catch (e) {
      if (mounted) setState(() => error = friendlyError(e));
    }
  }

  Future<void> askForNote(
      String title, Future<void> Function(String) send) async {
    var note = '';
    String? failure;
    var sending = false;
    var attempted = false;
    final success = await views.dialog<bool>(
        context,
        (ctx) => StatefulBuilder(
            builder: (ctx, update) => PopScope(
                canPop: !sending,
                child: AlertDialog(
                    title: Text(title),
                    content: Column(mainAxisSize: MainAxisSize.min, children: [
                      TextField(
                          maxLength: 1000,
                          maxLines: 4,
                          readOnly: attempted,
                          decoration: const InputDecoration(
                              labelText: 'Describe what happened'),
                          onChanged: (value) =>
                              update(() => note = value.trim())),
                      if (failure != null) Text(failure!),
                    ]),
                    actions: [
                      TextButton(
                          onPressed: sending ? null : () => Navigator.pop(ctx),
                          child: const Text('Cancel')),
                      FilledButton(
                          onPressed: sending || note.isEmpty
                              ? null
                              : () async {
                                  if (!views.open || sending) return;
                                  update(() {
                                    sending = true;
                                    attempted = true;
                                    failure = null;
                                  });
                                  try {
                                    await send(note);
                                    if (ctx.mounted &&
                                        views.open &&
                                        ModalRoute.of(ctx)?.isCurrent == true)
                                      Navigator.pop(ctx, true);
                                  } catch (e) {
                                    if (ctx.mounted && views.open)
                                      update(() {
                                        sending = false;
                                        failure = friendlyError(e);
                                      });
                                  }
                                },
                          child: Text(sending
                              ? 'Sending…'
                              : attempted
                                  ? 'Retry'
                                  : 'Submit'))
                    ]))),
        dismissible: false);
    if (mounted && success == true && views.open) refresh();
  }

  Future<void> agree(Map revision) async {
    final stage = revision['stage'] as String;
    final number = revision['revision'] as int;
    final ok = await views.dialog<bool>(
        context,
        (ctx) => AlertDialog(
                title: Text(
                    'Acknowledge ${stage.toLowerCase()} revision $number?'),
                content: const Text(
                    'Confirm that you reviewed this checklist and its attached photos. This records your agreement about condition. It does not authorize a payment.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Go back')),
                  FilledButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      child: const Text('Acknowledge'))
                ]));
    if (ok == true && mounted)
      await action(() => api.acknowledge(stage, number));
  }

  Future<void> edit(String stage, int next, Map? prior) async {
    final saved = await views.push<bool>(
        context,
        MaterialPageRoute(
            builder: (_) => _ChecklistEditor(
                api: api,
                views: views,
                stage: stage,
                revision: next,
                prior: prior)));
    if (mounted && saved == true) refresh();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Pickup and return')),
      body: FutureBuilder<Map<String, dynamic>>(
          future: record,
          builder: (ctx, snapshot) {
            if (!views.currentSession)
              return const Center(
                  child: Text('Reopen this booking with the current account.'));
            if (snapshot.connectionState != ConnectionState.done)
              return const LoadingPanel();
            if (snapshot.hasError || snapshot.data == null)
              return StatePanel(
                  title: 'Couldn’t load handover',
                  message: friendlyError(snapshot.error ?? 'Unavailable'),
                  onAction: refresh);
            final data = snapshot.requireData;
            final revisions = (data['revisions'] as List? ?? [])
                .whereType<Map>()
                .toList()
              ..sort((a, b) =>
                  (b['revision'] as int).compareTo(a['revision'] as int));
            final party = ['RENTER', 'OWNER'].contains(data['role']);
            final dispute = data['dispute'] as Map?;
            final expired = data['evidenceExpired'] == true;
            final hasReturn = revisions.any((row) => row['stage'] == 'RETURN');
            return ListView(padding: const EdgeInsets.all(16), children: [
              const Text(
                  'Photos are private to the renter and owner. The assigned RiderSync reviewer can inspect them during an escalated dispute. Photos expire 30 days after return or dispute resolution, whichever is later.'),
              if (expired)
                const Text('The retention period for this evidence has ended.'),
              if (data['expiresAt'] != null)
                Text(
                    'Evidence expiry: ${bookingDateTime(context, data['expiresAt'])}'),
              if (error != null)
                Text(error!,
                    style:
                        TextStyle(color: Theme.of(context).colorScheme.error)),
              TextButton(
                  onPressed: busy ? null : refresh,
                  child: const Text('Refresh record')),
              for (final stage in ['PICKUP', 'RETURN'])
                ..._stage(stage, revisions, party, expired, hasReturn, data),
              for (final earlier
                  in (data['previousDisputes'] as List? ?? []).whereType<Map>())
                ExpansionTile(
                    title: const Text('Earlier resolved dispute'),
                    children: caseHistory(earlier)),
              if (dispute != null) ...[
                Text('Dispute · ${dispute['status']}',
                    style: Theme.of(context).textTheme.titleMedium),
                if (dispute['status'] == 'ESCALATED')
                  Text(dispute['assigned'] == true
                      ? 'Assigned to a RiderSync reviewer.'
                      : 'Waiting for a RiderSync reviewer.'),
                ...caseHistory(dispute),
                if (party &&
                    ['OPEN', 'ESCALATED'].contains(dispute['status']) &&
                    !expired)
                  OutlinedButton(
                      onPressed: busy
                          ? null
                          : () {
                              final id = RentalHandoverService.photoId();
                              askForNote(
                                  'Add a response to the dispute',
                                  (note) => api.respond(
                                      dispute['caseId'] as String, id, note));
                            },
                      child: const Text('Add response')),
                if (party && dispute['status'] == 'OPEN' && !expired)
                  OutlinedButton(
                      onPressed: busy
                          ? null
                          : () => askForNote(
                              'Escalate to RiderSync support',
                              (note) => api.escalate(
                                  dispute['caseId'] as String, note)),
                      child: const Text('Escalate dispute')),
              ],
            ]);
          }));

  List<Widget> caseHistory(Map dispute) => [
        for (final event
            in (dispute['history'] as List? ?? []).whereType<Map>())
          ListTile(
              title: Text("${event['action']} · ${event['by']}"),
              subtitle: Text([
                if (event['action'] == 'OPENED')
                  "${event['stage']} revision ${event['revision']}",
                bookingDateTime(context, event['at']),
                event['note']
              ].whereType<String>().join('\n'))),
      ];
  bool canDispute(Map data, Map row) {
    final current = data['dispute'] as Map?;
    if (current != null && current['status'] != 'RESOLVED') return false;
    final cases = [
      if (current != null) current,
      ...(data['previousDisputes'] as List? ?? []).whereType<Map>()
    ];
    return !cases.any((item) => (item['history'] as List? ?? [])
        .whereType<Map>()
        .any((event) =>
            event['action'] == 'OPENED' &&
            event['stage'] == row['stage'] &&
            event['revision'] == row['revision']));
  }

  List<Widget> _stage(String stage, List<Map> history, bool party, bool expired,
      bool hasReturn, Map data) {
    final rows = history.where((row) => row['stage'] == stage).toList();
    final latest = rows.isEmpty ? null : rows.first;
    final agreed = latest != null &&
        latest['ownerAcknowledgedAt'] != null &&
        latest['renterAcknowledgedAt'] != null;
    final canEdit = party &&
        !expired &&
        !agreed &&
        (stage == 'PICKUP'
            ? !hasReturn &&
                ['CONFIRMED', 'ACTIVE'].contains(data['bookingStatus'])
            : ['ACTIVE', 'COMPLETED'].contains(data['bookingStatus']));
    return [
      const Divider(),
      Text(stage == 'PICKUP' ? 'Pickup condition' : 'Return condition',
          style: Theme.of(context).textTheme.titleLarge),
      if (rows.isEmpty) const Text('No condition record yet.'),
      for (final row in rows)
        ExpansionTile(
            key: ValueKey('$stage-${row['revision']}'),
            initiallyExpanded: identical(row, latest),
            title: Text("Revision ${row['revision']} · ${row['recordedBy']}"),
            subtitle: Text(bookingDateTime(context, row['recordedAt'])),
            children: [
              ListTile(
                  title: Text(
                      "Odometer ${row['odometerKm']} km · Fuel ${row['fuelPercent']}%"),
                  subtitle: Text(
                      "Equipment: ${row['equipment']}\nDamage: ${row['damage']}")),
              for (final id in (row['photoIds'] as List? ?? [])
                  .whereType<String>()
                  .indexed)
                TextButton(
                    onPressed: expired ? null : () => inspect(stage, id.$2),
                    child: Text('View private photo ${id.$1 + 1}')),
              for (final side in ['owner', 'renter'])
                Text(row['${side}AcknowledgedAt'] == null
                    ? 'Awaiting $side acknowledgment'
                    : '$side acknowledged · ${row['${side}AcknowledgedAt']}'),
              if (identical(row, latest) &&
                  canEdit &&
                  row[data['role'] == 'OWNER'
                          ? 'ownerAcknowledgedAt'
                          : 'renterAcknowledgedAt'] ==
                      null)
                OutlinedButton(
                    onPressed: busy ? null : () => agree(row),
                    child: const Text('Review acknowledgment')),
              if (party && !expired && canDispute(data, row))
                TextButton(
                    onPressed: busy
                        ? null
                        : () => askForNote(
                            'Dispute this condition record',
                            (note) => api.dispute(
                                stage, row['revision'] as int, note)),
                    child: const Text('Report a discrepancy')),
            ]),
      if (canEdit)
        FilledButton(
            onPressed: busy
                ? null
                : () =>
                    edit(stage, 1 + (latest?['revision'] as int? ?? 0), latest),
            child: Text(latest == null
                ? 'Record ${stage.toLowerCase()}'
                : 'Propose a corrected checklist')),
    ];
  }
}

Future<void> _showConditionPhoto(
    BuildContext context, _EvidenceViews views, Future<Uint8List> bytes) async {
  final data = await bytes;
  if (!context.mounted ||
      !views.open ||
      ModalRoute.of(context)?.isCurrent != true) return;
  final image = MemoryImage(data);
  try {
    await views.dialog<void>(
        context,
        (ctx) => AlertDialog(
                title: const Text('Condition photo'),
                content: InteractiveViewer(
                    child: Image(image: image, fit: BoxFit.contain)),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx),
                      child: const Text('Close'))
                ]));
  } finally {
    await image.evict();
  }
}

class _ChecklistEditor extends StatefulWidget {
  final RentalHandoverService api;
  final _EvidenceViews views;
  final String stage;
  final int revision;
  final Map? prior;
  const _ChecklistEditor(
      {required this.api,
      required this.views,
      required this.stage,
      required this.revision,
      required this.prior});
  @override
  State<_ChecklistEditor> createState() => _ChecklistEditorState();
}

class _ChecklistEditorState extends State<_ChecklistEditor> {
  final form = GlobalKey<FormState>();
  final photos = <({String id, Uint8List bytes})>[];
  late final selected =
      (widget.prior?['photoIds'] as List? ?? []).whereType<String>().toSet();
  late Future<List<Map>> previousPhotos = widget.api.listPhotos(widget.stage);
  int get photoCount => photos.length + selected.length;
  Future<void> showSaved(String id) async {
    try {
      await _showConditionPhoto(
          context, widget.views, widget.api.photo(widget.stage, id));
    } catch (e) {
      if (mounted) setState(() => error = friendlyError(e));
    }
  }

  Future<void> discard(String id) async {
    setState(() => busy = true);
    try {
      await widget.api.discard(widget.stage, id);
      if (mounted)
        setState(() {
          selected.remove(id);
          previousPhotos = widget.api.listPhotos(widget.stage);
        });
    } catch (e) {
      if (mounted) setState(() => error = friendlyError(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  late final fuel =
      TextEditingController(text: widget.prior?['fuelPercent']?.toString());
  late final odometer =
      TextEditingController(text: widget.prior?['odometerKm']?.toString());
  late final equipment =
      TextEditingController(text: widget.prior?['equipment']?.toString());
  late final damage =
      TextEditingController(text: widget.prior?['damage']?.toString());
  bool busy = false;
  String? error;
  @override
  void dispose() {
    for (final field in [fuel, odometer, equipment, damage]) {
      field.dispose();
    }
    super.dispose();
  }

  Future<void> pick() async {
    if (busy || photoCount >= 4 || !widget.views.open) return;
    setState(() => busy = true);
    try {
      final file = await ImagePicker().pickImage(
          source: ImageSource.gallery,
          maxWidth: 1600,
          maxHeight: 1600,
          imageQuality: 80,
          requestFullMetadata: false);
      if (file == null) return;
      if (await file.length() > RentalHandoverService.maxBytes)
        throw const FormatException('Choose a JPEG or PNG of at most 1 MiB.');
      final bytes = await file.readAsBytes();
      if (mounted)
        setState(() =>
            photos.add((id: RentalHandoverService.photoId(), bytes: bytes)));
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> save() async {
    if (busy || !widget.views.open || form.currentState?.validate() != true)
      return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      for (final photo in photos) {
        if (!mounted || !widget.views.open) return;
        await widget.api.upload(widget.stage, photo.id, photo.bytes);
      }
      if (!mounted || !widget.views.open) return;
      await widget.api.submit(widget.stage, widget.revision, {
        'fuelPercent': int.parse(fuel.text.trim()),
        'odometerKm': int.parse(odometer.text.trim()),
        'equipment': equipment.text.trim(),
        'damage': damage.text.trim(),
        'photoIds': [...selected, ...photos.map((photo) => photo.id)]
      });
      if (mounted &&
          widget.views.open &&
          ModalRoute.of(context)?.isCurrent == true)
        Navigator.pop(context, true);
    } catch (e) {
      if (mounted) setState(() => error = friendlyError(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Widget number(TextEditingController controller, String label, int max) =>
      TextFormField(
          controller: controller,
          enabled: !busy,
          decoration: InputDecoration(labelText: label),
          keyboardType: TextInputType.number,
          validator: (s) {
            final value = int.tryParse(s?.trim() ?? '');
            return value == null || value < 0 || value > max
                ? 'Enter a whole number from 0 to $max.'
                : null;
          });
  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: Text(
              '${widget.stage.toLowerCase()} · revision ${widget.revision}')),
      body: Form(
          key: form,
          child: ListView(padding: const EdgeInsets.all(16), children: [
            number(odometer, 'Odometer (km)', 9999999),
            number(fuel, 'Fuel (%)', 100),
            for (final entry in [
              (equipment, 'Included equipment'),
              (damage, 'Existing damage')
            ])
              TextFormField(
                  controller: entry.$1,
                  enabled: !busy,
                  maxLength: 500,
                  maxLines: 2,
                  decoration: InputDecoration(labelText: entry.$2),
                  validator: (s) => (s ?? '').trim().isEmpty
                      ? 'Describe what you saw, or enter “None”.'
                      : null),
            if (widget.prior != null)
              const Text(
                  'Earlier revisions keep their original photos. Select the photos for this revision.'),
            FutureBuilder<List<Map>>(
                future: previousPhotos,
                builder: (ctx, snapshot) {
                  if (snapshot.hasError)
                    return TextButton(
                        onPressed: () => setState(() => previousPhotos =
                            widget.api.listPhotos(widget.stage)),
                        child: const Text('Retry loading earlier photos'));
                  return Column(children: [
                    for (final photo in (snapshot.data ?? <Map>[]).indexed)
                      Row(children: [
                        Checkbox(
                            value: selected.contains(photo.$2['id']),
                            onChanged: busy ||
                                    (!selected.contains(photo.$2['id']) &&
                                        photoCount >= 4)
                                ? null
                                : (on) => setState(() {
                                      if (on == true) {
                                        selected.add(photo.$2['id'] as String);
                                      } else {
                                        selected.remove(photo.$2['id']);
                                      }
                                    })),
                        Expanded(
                            child: TextButton(
                                onPressed: () => showSaved(photo.$2['id']),
                                child: Text(
                                    '${photo.$2['bound'] == true ? 'Earlier photo' : 'Your draft photo'} ${photo.$1 + 1}'))),
                        if (photo.$2['bound'] == false)
                          IconButton(
                              tooltip: 'Delete unattached draft',
                              onPressed:
                                  busy ? null : () => discard(photo.$2['id']),
                              icon: const Icon(Icons.delete_outline)),
                      ])
                  ]);
                }),
            for (final photo in photos.indexed)
              ListTile(
                  title: Text('Selected photo ${photo.$1 + 1}'),
                  onTap: () => _showConditionPhoto(
                      context, widget.views, Future.value(photo.$2.bytes)),
                  trailing: IconButton(
                      tooltip: 'Remove photo',
                      icon: const Icon(Icons.close),
                      onPressed: busy
                          ? null
                          : () => setState(() => photos.removeAt(photo.$1)))),
            if (photoCount < 4)
              OutlinedButton(
                  onPressed: busy ? null : pick,
                  child: const Text('Add private photo')),
            if (error != null)
              Text(error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error)),
            FilledButton(
                onPressed: busy ? null : save,
                child: Text(busy ? 'Saving…' : 'Save condition record')),
          ])));
}
