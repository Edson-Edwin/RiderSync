import 'dart:async';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import '../core/network/request_id.dart';
import '../core/storage/secure_storage.dart';
import '../services/api_service.dart';
import '../services/manual_sos_service.dart' show ManualSosService;
import '../services/ride_recap_service.dart';
import '../widgets/app_ui.dart';
import 'create_ride_screen.dart';

class RideRecapScreen extends StatefulWidget {
  final String rideId, userId;
  const RideRecapScreen(
      {super.key, required this.rideId, required this.userId});
  @override
  State<RideRecapScreen> createState() => _RecapState();
}

class _RecapState extends State<RideRecapScreen> with WidgetsBindingObserver {
  late final api = RideRecapService(widget.rideId);
  final session = SecureStorage.sessionGeneration;
  late final StreamSubscription<int> sessionChanges;
  bool get current => mounted && session == SecureStorage.sessionGeneration;
  RideRecap? record;
  Map<String, String> names = {};
  String? error;
  bool busy = false;
  int version = 0, photoIndex = 0;
  final seen = <String>{};
  ({String id, Uint8List bytes})? pending;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    sessionChanges = SecureStorage.sessionChanges.listen((_) {
      if (mounted && !current)
        setState(() {
          version++;
          record = null;
          pending = null;
          names = {};
          seen.clear();
          error = 'Reopen this ride with the current account.';
        });
    });
    loadNames();
    load();
  }

  Future<void> loadNames() async {
    try {
      final roster = await ApiService.participants(widget.rideId);
      if (current)
        setState(() => names = {
              for (final p in roster.whereType<Map>())
                if (p['user_id'] is String && p['full_name'] is String)
                  p['user_id'] as String: p['full_name'] as String
            });
    } catch (_) {} // Missing profile labels do not prevent private self-reporting.
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    sessionChanges.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!current) return;
    if (state == AppLifecycleState.paused)
      setState(() {
        version++;
        record = null;
        seen.clear();
      });
    if (state == AppLifecycleState.resumed && !busy) load();
  }

  Future<void> load({String? message}) async {
    if (!current) return;
    final intent = ++version;
    try {
      final result = await api.read();
      if (!current || intent != version) return;
      setState(() {
        if (record?.revision != result.revision) {
          seen.clear();
          photoIndex = 0;
        }
        if (pending != null && result.mine.contains(pending!.id))
          pending = null;
        record = result;
        error = message;
      });
    } catch (e) {
      if (current && intent == version)
        setState(() {
          record = null;
          seen.clear();
          error = friendlyError(e);
        });
    }
  }

  Future<void> perform(Future<void> Function() work) async {
    if (!current || busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    String? failure;
    try {
      await work();
    } catch (e) {
      failure = friendlyError(e);
    }
    await load(message: failure);
    if (current) setState(() => busy = false);
  }

  Future<void> choose() async {
    if (!current || busy) return;
    try {
      final file = await ImagePicker().pickImage(
          source: ImageSource.gallery,
          maxWidth: 1600,
          maxHeight: 1600,
          imageQuality: 75,
          requestFullMetadata: false);
      if (file == null || !current) return;
      if (await file.length() > maxRecapBytes)
        throw const FormatException('Choose a JPEG or PNG of at most 320 KiB.');
      final bytes = await file.readAsBytes();
      if (bytes.isEmpty || bytes.length > maxRecapBytes)
        throw const FormatException('Choose a JPEG or PNG of at most 320 KiB.');
      if (current) setState(() => pending = (id: newRequestId(), bytes: bytes));
    } catch (e) {
      if (current) setState(() => error = friendlyError(e));
    }
  }

  Future<void> copyLink(RideRecap reviewed) async {
    await perform(() async {
      final latest = await api.read();
      final url = publicRecapLink(ManualSosService.origin, latest.token);
      if (!current ||
          url == null ||
          latest.token != reviewed.token ||
          latest.revision != reviewed.revision)
        throw const FormatException(
            'The published link changed. Review the current recap.');
      await Clipboard.setData(ClipboardData(text: url.toString()));
      if (current) showMessage(context, 'Public recap link copied.');
    });
  }

  Future<void> reuse() async {
    if (!current || busy) return;
    setState(() => busy = true);
    try {
      final seed = await api.template();
      if (current)
        await Navigator.push(
            context,
            MaterialPageRoute(
                builder: (_) => CreateRideScreen(template: seed)));
    } catch (e) {
      if (current) setState(() => error = friendlyError(e));
    } finally {
      if (current) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = record, preview = r?.preview, revision = r?.revision;
    final images = preview?.photos ?? <RecapPhoto>[];
    final displayed = images.isEmpty
        ? null
        : images[photoIndex.clamp(0, images.length - 1).toInt()];
    final hasContent = preview?.plannedStops != null || images.isNotEmpty;
    final reviewedPhotos = images.every((p) => seen.contains(p.id));
    final reported = r?.arrivals[widget.userId];
    return Scaffold(
        appBar: AppBar(title: const Text('Ride recap'), actions: [
          IconButton(
              tooltip: 'Refresh recap',
              onPressed: current && !busy ? load : null,
              icon: const Icon(Icons.refresh))
        ]),
        body: r == null
            ? error == null
                ? const LoadingPanel()
                : StatePanel(
                    title: 'Recap unavailable',
                    message: error!,
                    onAction: current ? load : null)
            : ListView(padding: const EdgeInsets.all(16), children: [
                Text('Arrival check-in',
                    style: Theme.of(context).textTheme.titleLarge),
                const Text(
                    'Participants report their own arrival. This list stays within the ride.'),
                for (final a in r.arrivals.entries)
                  Text(
                      '${a.key == widget.userId ? 'You' : names[a.key] ?? 'Rider ${a.key.substring(0, a.key.length.clamp(0, 8).toInt())}'} · ${a.value ? 'Arrival reported' : 'No report yet'}'),
                if (reported != null)
                  OutlinedButton(
                      onPressed: busy
                          ? null
                          : () => perform(() => api.arrival(!reported)),
                      child: Text(reported
                          ? 'Withdraw my arrival report'
                          : 'Report my arrival')),
                const Divider(),
                Text('Public preview',
                    style: Theme.of(context).textTheme.titleLarge),
                if (preview == null) ...[
                  Text(r.owner
                      ? 'Prepare a private preview for riders to review.'
                      : 'The organizer has not prepared a preview yet.'),
                  if (r.owner) ...[
                    FilledButton(
                        onPressed: busy
                            ? null
                            : () => perform(() => api.prepare(false, null)),
                        child: const Text('Prepare without route summary')),
                    OutlinedButton(
                        onPressed: busy
                            ? null
                            : () => perform(() => api.prepare(true, null)),
                        child: const Text(
                            'Include planned distance and stop count')),
                  ],
                ] else if (revision != null) ...[
                  if (preview.plannedKm != null)
                    Text('Planned distance: ${preview.plannedKm} km'),
                  if (preview.plannedStops != null)
                    Text('Planned stops: ${preview.plannedStops}'),
                  if (images.isEmpty) const Text('No photos in this preview.'),
                  if (displayed != null) ...[
                    Text('Photo ${photoIndex + 1} of ${images.length}'),
                    _RecapPhotoView(
                        key: ValueKey('$revision-${displayed.id}'),
                        photo: displayed,
                        onRendered: () {
                          if (current &&
                              record?.revision == revision &&
                              !seen.contains(displayed.id))
                            setState(() => seen.add(displayed.id));
                        }),
                    if (images.length > 1)
                      Wrap(spacing: 12, children: [
                        TextButton(
                            onPressed: photoIndex > 0
                                ? () => setState(() => photoIndex--)
                                : null,
                            child: const Text('Previous photo')),
                        TextButton(
                            onPressed: photoIndex + 1 < images.length
                                ? () => setState(() => photoIndex++)
                                : null,
                            child: const Text('Next photo'))
                      ]),
                    if (r.owner || r.mine.contains(displayed.id))
                      TextButton(
                          onPressed: busy
                              ? null
                              : () => perform(
                                  () => api.remove(revision, displayed.id)),
                          child:
                              const Text('Remove this photo from the recap')),
                  ],
                  const Divider(),
                  const Text(
                      'Editing the preview invalidates approvals and any existing link. Everyone must approve these exact contents before publication.'),
                  if (r.owner)
                    OutlinedButton(
                        onPressed: busy
                            ? null
                            : () => perform(() => api.prepare(
                                preview.plannedStops == null, revision)),
                        child: Text(preview.plannedStops == null
                            ? 'Include planned route summary'
                            : 'Remove planned route summary')),
                  if (images.length < 4 && pending == null)
                    OutlinedButton(
                        onPressed: busy ? null : choose,
                        child: const Text('Choose a photo')),
                  if (pending != null) ...[
                    _RecapPhotoView(
                        key: ValueKey(pending!.id),
                        photo: RecapPhoto(pending!.id, pending!.bytes),
                        onRendered: () {}),
                    const Text(
                        'The selected photo will be visible to the group for review. Check faces, plates and places before adding it.'),
                    FilledButton(
                        onPressed: busy || images.length >= 4
                            ? null
                            : () => perform(() => api.upload(
                                revision, pending!.id, pending!.bytes)),
                        child: const Text('Add selected photo to preview')),
                    TextButton(
                        onPressed:
                            busy ? null : () => setState(() => pending = null),
                        child: const Text('Discard selection')),
                  ],
                  Text(
                      '${r.approvals} of ${r.requiredCount} participants approved this preview.'),
                  if (!hasContent)
                    const Text(
                        'Add a photo or a planned route summary before requesting approval.'),
                  if (!reviewedPhotos && !r.approved)
                    const Text('View each photo before approving.'),
                  FilledButton(
                      onPressed: busy ||
                              (!r.approved && (!reviewedPhotos || !hasContent))
                          ? null
                          : () =>
                              perform(() => api.approve(revision, !r.approved)),
                      child: Text(r.approved
                          ? 'Withdraw my approval'
                          : 'Approve this public preview')),
                  if (r.owner && r.token == null)
                    OutlinedButton(
                        onPressed: busy ||
                                !hasContent ||
                                !r.approved ||
                                r.approvals != r.requiredCount ||
                                !reviewedPhotos
                            ? null
                            : () => perform(() => api.publish(revision, true)),
                        child: const Text('Publish link for anyone to view')),
                  if (r.owner && r.token != null) ...[
                    const Text('Anyone with the link can view this preview.'),
                    if (publicRecapLink(ManualSosService.origin, r.token) !=
                        null)
                      FilledButton(
                          onPressed: busy ? null : () => copyLink(r),
                          child: const Text('Copy public recap link'))
                    else
                      const Text(
                          'Open RiderSync on the web to copy the public link.'),
                    OutlinedButton(
                        onPressed: busy
                            ? null
                            : () => perform(() => api.publish(revision, false)),
                        child: const Text('Disable public link')),
                  ],
                ],
                if (r.owner) ...[
                  const Divider(),
                  const Text(
                      'Reuse the ordered stops in a private draft. Review addresses and choose a new departure before publishing.'),
                  OutlinedButton(
                      onPressed: busy ? null : reuse,
                      child: const Text('Review a new private ride draft'))
                ],
                if (error != null)
                  Semantics(liveRegion: true, child: Text(error!)),
              ]));
  }
}

class _RecapPhotoView extends StatefulWidget {
  final RecapPhoto photo;
  final VoidCallback onRendered;
  const _RecapPhotoView(
      {super.key, required this.photo, required this.onRendered});
  @override
  State<_RecapPhotoView> createState() => _PhotoState();
}

class _PhotoState extends State<_RecapPhotoView> {
  late final image = MemoryImage(widget.photo.bytes);
  bool visible = false;
  @override
  void dispose() {
    image.evict();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SizedBox(
      height: 260,
      child: InteractiveViewer(
          child: Image(
              image: image,
              fit: BoxFit.contain,
              frameBuilder: (ctx, child, frame, sync) {
                if (frame != null && !visible) {
                  visible = true;
                  WidgetsBinding.instance.addPostFrameCallback((_) {
                    if (mounted) widget.onRendered();
                  });
                }
                return child;
              },
              errorBuilder: (_, __, ___) => const Center(
                  child:
                      Text('Photo unavailable. Refresh before approving.')))));
}
