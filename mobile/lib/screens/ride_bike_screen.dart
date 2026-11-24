import 'dart:async';

import 'package:flutter/material.dart';
import '../core/errors/exceptions.dart';
import '../core/storage/secure_storage.dart';
import '../models/motorcycle_model.dart';
import '../services/api_service.dart';
import '../services/garage_readiness_service.dart';
import '../widgets/app_ui.dart';

class RideBikeScreen extends StatefulWidget {
  const RideBikeScreen({super.key, required this.rideId, required this.names});
  final String rideId;
  final Map<String, String> names;
  @override
  State<RideBikeScreen> createState() => _RideBikeState();
}

class _RideBikeState extends State<RideBikeScreen> {
  final account = SecureStorage.sessionGeneration;
  late final StreamSubscription<int> session;
  bool get current => mounted && account == SecureStorage.sessionGeneration;
  final make = TextEditingController(), model = TextEditingController();
  String kind = 'NOT_DECIDED';
  String? bike, revision, message;
  bool share = false, busy = false;
  int page = 0;
  late Future<Map> choice, roster;
  late Future<List<MotorcycleModel>> garage;
  static const kinds = {
    'NOT_DECIDED': 'Decide later',
    'GARAGE': 'From my garage',
    'BORROWED': 'Borrowed motorcycle',
    'RENTED': 'Rented motorcycle',
  };

  @override
  void initState() {
    super.initState();
    session = SecureStorage.sessionChanges.listen((_) {
      if (mounted) setState(() {});
    });
    choice = readChoice()..ignore();
    roster = GarageReadinessService.roster(widget.rideId, page)..ignore();
  }

  Future<List<MotorcycleModel>> readGarage() {
    // A fast failure can arrive before the newly mounted FutureBuilder listens.
    // It still receives the same error so it can offer a retry.
    return ApiService.listMotorcycles()..ignore();
  }

  Future<Map> readChoice() async {
    final data = await GarageReadinessService.choice(widget.rideId);
    if (current) {
      kind = data['kind'] as String;
      bike = data['garage_bike_id'] as String?;
      share = data['share_with_ride'] == true;
      revision = data['revision'] as String;
      make.text = data['make'] as String? ?? '';
      model.text = data['model'] as String? ?? '';
      if (kind == 'GARAGE') garage = readGarage();
    }
    return data;
  }

  void setKind(String value) => setState(() {
        kind = value;
        share = false;
        bike = null;
        make.clear();
        model.clear();
        if (kind == 'GARAGE') garage = readGarage();
      });

  Future<void> save() async {
    if (busy || !current || revision == null) return;
    if (kind == 'GARAGE' && bike == null) {
      setState(() => message = 'Choose a motorcycle from your garage.');
      return;
    }
    if (kind == 'BORROWED' || kind == 'RENTED') {
      final noMake = make.text.trim().isEmpty,
          noModel = model.text.trim().isEmpty;
      if (noMake != noModel || (share && noMake)) {
        setState(() => message =
            'Enter both make and model, or leave both blank for a private choice.');
        return;
      }
    }
    setState(() {
      busy = true;
      message = null;
    });
    try {
      await GarageReadinessService.choose(widget.rideId,
          kind: kind,
          revision: revision!,
          bike: bike,
          share: share,
          make: make.text,
          model: model.text);
      if (current)
        setState(() {
          message = 'Ride motorcycle saved.';
          choice = readChoice()..ignore();
          page = 0;
          roster = GarageReadinessService.roster(widget.rideId, page)..ignore();
        });
    } catch (e) {
      if (current)
        setState(() {
          if (e is ServerException && e.statusCode == 409) {
            message = 'The saved choice changed. Review it and choose again.';
            choice = readChoice()..ignore();
          } else {
            message = friendlyError(e);
          }
        });
    } finally {
      if (current) setState(() => busy = false);
    }
  }

  @override
  void dispose() {
    session.cancel();
    make.dispose();
    model.dispose();
    super.dispose();
  }

  Widget garagePicker() => FutureBuilder<List<MotorcycleModel>>(
      future: garage,
      builder: (context, snap) {
        if (snap.hasError)
          return TextButton(
              onPressed: busy
                  ? null
                  : () => setState(() {
                        garage = readGarage();
                      }),
              child: const Text('Garage unavailable. Retry'));
        if (!snap.hasData) return const LinearProgressIndicator();
        final bikes = snap.requireData;
        return DropdownButton<String>(
            value: bike,
            isExpanded: true,
            hint: Text(
                bikes.isEmpty ? 'Your garage is empty' : 'Select motorcycle'),
            items: [
              if (bike != null && !bikes.any((b) => b.id == bike))
                DropdownMenuItem(
                    value: bike,
                    child: const Text('Previous motorcycle unavailable')),
              for (final b in bikes)
                DropdownMenuItem(
                    value: b.id, child: Text('${b.make} ${b.model}')),
            ],
            onChanged: busy
                ? null
                : (id) => setState(() {
                      bike = id;
                      share = false;
                    }));
      });

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Ride motorcycles')),
      body: !current
          ? const Center(child: Text('Sign in again to view ride motorcycles.'))
          : ListView(padding: const EdgeInsets.all(20), children: [
              const Text(
                  'Your choice applies to this ride. You can decide later and still ride.'),
              FutureBuilder<Map>(
                  future: choice,
                  builder: (context, snap) {
                    if (snap.connectionState != ConnectionState.done)
                      return const LinearProgressIndicator();
                    if (snap.hasError)
                      return TextButton(
                          onPressed: () => setState(() {
                                choice = readChoice()..ignore();
                              }),
                          child: Text(
                              '${friendlyError(snap.error!)} Retry choice'));
                    return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          DropdownButton<String>(
                              value: kind,
                              isExpanded: true,
                              items: [
                                for (final entry in kinds.entries)
                                  DropdownMenuItem(
                                      value: entry.key,
                                      child: Text(entry.value))
                              ],
                              onChanged: busy
                                  ? null
                                  : (v) {
                                      if (v != null) setKind(v);
                                    }),
                          if (kind == 'GARAGE') garagePicker(),
                          if (kind == 'BORROWED' || kind == 'RENTED')
                            for (final entry
                                in {'Make': make, 'Model': model}.entries)
                              TextField(
                                  controller: entry.value,
                                  enabled: !busy,
                                  maxLength: 100,
                                  onChanged: (_) {
                                    if (share) setState(() => share = false);
                                  },
                                  decoration: InputDecoration(
                                      labelText: '${entry.key} (optional)')),
                          if (kind != 'NOT_DECIDED')
                            SwitchListTile(
                                value: share,
                                title: const Text(
                                    'Share make and model with confirmed riders on this ride'),
                                onChanged: busy
                                    ? null
                                    : (v) => setState(() => share = v)),
                          FilledButton(
                              onPressed: busy ? null : save,
                              child: const Text('Save ride motorcycle')),
                        ]);
                  }),
              if (message != null)
                Semantics(liveRegion: true, child: Text(message!)),
              const Divider(),
              Text('Motorcycles shared by riders',
                  style: Theme.of(context).textTheme.titleMedium),
              FutureBuilder<Map>(
                  future: roster,
                  builder: (context, snap) {
                    if (snap.connectionState != ConnectionState.done)
                      return const LinearProgressIndicator();
                    if (snap.hasError)
                      return TextButton(
                          onPressed: () => setPage(page),
                          child: const Text('Retry shared motorcycles'));
                    final rows = snap.requireData['items'] as List;
                    return Column(children: [
                      if (rows.isEmpty)
                        const Text('No motorcycles shared on this page.'),
                      for (final r in rows)
                        ListTile(
                            title: Text(widget.names[r['user_id']] ??
                                'Ride participant'),
                            subtitle: Text('${r['make']} ${r['model']}')),
                      if (page > 0 || snap.requireData['has_more'] == true)
                        Wrap(children: [
                          TextButton(
                              onPressed:
                                  page == 0 ? null : () => setPage(page - 1),
                              child: const Text('Previous')),
                          TextButton(
                              onPressed: snap.requireData['has_more'] == true
                                  ? () => setPage(page + 1)
                                  : null,
                              child: const Text('Next')),
                        ]),
                    ]);
                  }),
            ]));
  void setPage(int value) => setState(() {
        page = value;
        roster = GarageReadinessService.roster(widget.rideId, page)..ignore();
      });
}
