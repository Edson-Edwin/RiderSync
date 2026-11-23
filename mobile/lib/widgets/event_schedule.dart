import 'dart:async';
import 'package:flutter/material.dart';

import '../core/errors/exceptions.dart';
import '../core/storage/secure_storage.dart';
import '../models/event_venue_time.dart';
import '../services/event_venue_time_service.dart';
import 'app_ui.dart';
import 'event_venue_clock.dart';

/// The original instants determine the lifecycle and which PATCH fields changed.
class EventSchedule {
  EventSchedule([Map<String, dynamic>? event])
      : status = event?['status'] as String?,
        isNew = event == null,
        originalVersion =
            event?['version'] is int ? event!['version'] as int : null,
        originalStart = _local(event?['start_at']),
        originalEnd = _local(event?['end_at']) {
    final venue = EventVenueClock.fromEvent(event ?? const {});
    originalZone = zone = venue.zone;
    originalVenueStart = venueStart = venue.venueStart;
    venueEnd = venue.venueEnd;
    start = originalStart;
    end = originalEnd;
  }

  final String? status;
  final bool isNew;
  final int? originalVersion;
  final DateTime? originalStart, originalEnd;
  late final String? originalZone;
  late final EventVenueTime? originalVenueStart;
  DateTime? start, end;
  String? zone;
  EventVenueTime? venueStart, venueEnd;

  static DateTime? _local(dynamic value) =>
      value is String ? DateTime.tryParse(value)?.toLocal() : null;

  static DateTime? resolveLocalMinute(
      DateTime date, TimeOfDay time, DateTime? original) {
    final local =
        DateTime(date.year, date.month, date.day, time.hour, time.minute);
    if (!DateUtils.isSameDay(date, local) ||
        local.hour != time.hour ||
        local.minute != time.minute) {
      return null;
    }
    // Re-selecting the same minute keeps sub-minute precision and the original
    // offset when clocks repeat an hour at the end of daylight saving time.
    if (original != null &&
        DateUtils.isSameDay(original, date) &&
        original.hour == time.hour &&
        original.minute == time.minute) {
      return original;
    }
    return local;
  }

  bool get historical => status == 'COMPLETED';
  bool get cancelled => status == 'CANCELLED';
  bool startLocked(DateTime now) =>
      cancelled ||
      status == 'ONGOING' ||
      (status == 'PUBLISHED' && originalStart?.isAfter(now) == false);

  bool get _startChanged =>
      start?.microsecondsSinceEpoch != originalStart?.microsecondsSinceEpoch;
  bool get _endChanged =>
      end?.microsecondsSinceEpoch != originalEnd?.microsecondsSinceEpoch;

  ({String field, String message})? validate(DateTime now) {
    if (!isNew && !_startChanged && !_endChanged) return null;
    final from = start;
    final until = end;
    if (from == null) {
      return (field: 'start_at', message: 'Choose a start time.');
    }
    if (cancelled) {
      return (
        field: _startChanged ? 'start_at' : 'end_at',
        message: 'The schedule is locked for cancelled events.'
      );
    }
    final live = startLocked(now);
    if (live && _startChanged) {
      return (field: 'start_at', message: 'The start time is locked.');
    }
    if (historical && from.isAfter(now)) {
      return (field: 'start_at', message: 'Choose a start time in the past.');
    }
    if (!historical && !live && !from.isAfter(now)) {
      return (field: 'start_at', message: 'Choose a future start time.');
    }
    if (until != null) {
      if (historical && until.isAfter(now)) {
        return (field: 'end_at', message: 'Choose an end time in the past.');
      }
      if (live && _endChanged && !until.isAfter(now)) {
        return (field: 'end_at', message: 'Choose a future end time.');
      }
      if (!until.isAfter(from)) {
        return (
          field: 'end_at',
          message: 'End time must be after the start time.'
        );
      }
    }
    return null;
  }

  bool get _zoneChanged => zone != originalZone;

  Map<String, dynamic> get payload => {
        if (isNew || _startChanged)
          'start_at': start?.toUtc().toIso8601String(),
        if (_endChanged) 'end_at': end?.toUtc().toIso8601String(),
        if (zone != null && (isNew || _zoneChanged)) 'venue_time_zone': zone,
        if (!isNew &&
            originalVersion != null &&
            (_zoneChanged || _startChanged || _endChanged))
          'expected_version': originalVersion,
      };
}

/// Keep every field mounted so off-screen validation errors can be scrolled into view.
class EventFormBody extends StatelessWidget {
  const EventFormBody({super.key, required this.children});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch, children: children));
}

class EventScheduleFields extends StatefulWidget {
  const EventScheduleFields(
      {super.key,
      required this.schedule,
      required this.enabled,
      this.onResolving});
  final EventSchedule schedule;
  final bool enabled;
  final ValueChanged<bool>? onResolving;

  @override
  State<EventScheduleFields> createState() => EventScheduleFieldsState();
}

class EventScheduleFieldsState extends State<EventScheduleFields> {
  final _startKey = GlobalKey(), _endKey = GlobalKey(), _zoneKey = GlobalKey();
  final _account = SecureStorage.sessionGeneration;
  late final StreamSubscription<int> _sessionChanges;
  bool _resolving = false, _pickerOpen = false;
  EventVenueTime? _venueReference;

  bool get _current => mounted && _account == SecureStorage.sessionGeneration;
  bool get _available => _current && widget.enabled && !_resolving;
  final _errors = <String, String>{};
  final _invalidLocalFields = <String>{};

  @override
  void initState() {
    super.initState();
    _sessionChanges = SecureStorage.sessionChanges.listen((generation) {
      if (generation != _account && mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    unawaited(_sessionChanges.cancel());
    super.dispose();
  }

  void _setResolving(bool resolving) {
    setState(() => _resolving = resolving);
    widget.onResolving?.call(resolving);
  }

  Future<void> _editZone() async {
    if (!_available || _pickerOpen || widget.schedule.cancelled) return;
    _pickerOpen = true;
    try {
      final s = widget.schedule;
      final zone = await showDialog<String>(
          context: context,
          useRootNavigator: false,
          builder: (_) => _VenueZoneDialog(current: s.zone));
      if (!_available || zone == null) return;
      if (zone == s.zone &&
          (s.start == null || s.venueStart != null) &&
          (s.end == null || s.venueEnd != null)) {
        setState(() {
          _errors.remove('venue_time_zone');
          _invalidLocalFields.remove('venue_time_zone');
        });
        return;
      }
      _setResolving(true);
      try {
        final projected = await EventVenueTimeService.resolve(
            zone: zone,
            startInstant: s.start ?? DateTime.now(),
            endInstant: s.end);
        if (!_current) return;
        setState(() {
          s.zone = zone;
          _venueReference = projected.start!.single;
          s.venueStart = s.start == null ? null : _venueReference;
          s.venueEnd = projected.end?.single;
          _errors.clear();
          _invalidLocalFields.clear();
        });
      } catch (error) {
        if (_current) _showError('venue_time_zone', friendlyError(error));
      } finally {
        if (_current) _setResolving(false);
      }
    } finally {
      _pickerOpen = false;
    }
  }

  void _showError(String field, String message) {
    setState(() => _errors[field] = message);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_current) return;
      final fieldContext = (switch (field) {
        'start_at' => _startKey,
        'end_at' => _endKey,
        _ => _zoneKey,
      })
          .currentContext;
      if (fieldContext != null) {
        Scrollable.ensureVisible(fieldContext, alignment: .3);
      }
    });
  }

  bool showApiError(Object e) {
    if (e is! ServerException ||
        !const {'start_at', 'end_at', 'venue_time_zone'}.contains(e.field)) {
      return false;
    }
    _showError(e.field!, e.message);
    return true;
  }

  bool validate() {
    if (!_current) return false;
    if (_resolving) {
      _showError('venue_time_zone', 'Wait for the venue time check to finish.');
      return false;
    }
    if (_invalidLocalFields.isNotEmpty) {
      final field = _invalidLocalFields.first;
      _showError(field, _errors[field]!);
      return false;
    }
    final issue = widget.schedule.validate(DateTime.now());
    if (issue == null) return true;
    _showError(issue.field, issue.message);
    return false;
  }

  Future<void> _pick(bool pickingEnd) async {
    if (!_available || _pickerOpen) return;
    _pickerOpen = true;
    try {
      await _pickDateTime(pickingEnd);
    } finally {
      _pickerOpen = false;
    }
  }

  Future<void> _pickDateTime(bool pickingEnd) async {
    final s = widget.schedule;
    final now = DateTime.now();
    final original = pickingEnd ? s.originalEnd : s.originalStart;
    final zone = s.zone;
    final field = pickingEnd ? 'end_at' : 'start_at';
    final dateForSeed = pickingEnd ? s.end ?? s.start : s.start;
    var projected = pickingEnd ? s.venueEnd : s.venueStart;
    if (zone != null && projected == null) {
      if (dateForSeed != null && pickingEnd && s.end == null) {
        projected = s.venueStart;
      }
      if (projected == null && dateForSeed == null) projected = _venueReference;
      if (projected == null) {
        _setResolving(true);
        try {
          final result = await EventVenueTimeService.resolve(
              zone: zone, startInstant: dateForSeed ?? now);
          projected = result.start!.single;
        } catch (error) {
          if (_current) _showError(field, friendlyError(error));
          return;
        } finally {
          if (_current) _setResolving(false);
        }
        if (!_available) return;
      }
    }
    final selected = projected?.wallTime ?? dateForSeed?.toLocal() ?? now;
    final selectedDay = DateUtils.dateOnly(selected);
    final first = s.historical
        ? DateTime(selected.year < 1900 ? selected.year : 1900)
        : DateUtils.dateOnly(
            zone == null ? now : now.subtract(const Duration(days: 2)));
    final horizon =
        DateUtils.dateOnly(now.add(Duration(days: s.isNew ? 730 : 3650)));
    final historicalLast = DateUtils.dateOnly(
        zone == null ? now : now.add(const Duration(days: 2)));
    final last = s.historical
        ? historicalLast
        : (selectedDay.isAfter(horizon) ? selectedDay : horizon);
    final initial = selectedDay.isBefore(first)
        ? first
        : (selectedDay.isAfter(last) ? last : selectedDay);
    final date = await showDatePicker(
        context: context,
        useRootNavigator: false,
        initialDate: initial,
        firstDate: first,
        lastDate: last);
    if (date == null || !_available) return;
    final time = await showTimePicker(
        context: context,
        useRootNavigator: false,
        initialTime: TimeOfDay.fromDateTime(selected));
    if (time == null || !_available) return;
    if (zone != null) {
      await _resolvePickedVenueTime(pickingEnd, zone, date, time);
      return;
    }
    final value = EventSchedule.resolveLocalMinute(date, time, original);
    if (value == null) {
      _invalidLocalFields.add(field);
      _showError(field,
          'That time does not exist in your time zone. Choose a different time.');
      return;
    }
    setState(() {
      if (pickingEnd) {
        s.end = value;
      } else {
        s.start = value;
      }
      _invalidLocalFields.remove(field);
      _errors.remove(field);
    });
  }

  Future<void> _resolvePickedVenueTime(
      bool isEnd, String zone, DateTime date, TimeOfDay time) async {
    final s = widget.schedule;
    final field = isEnd ? 'end_at' : 'start_at';
    final wall =
        DateTime.utc(date.year, date.month, date.day, time.hour, time.minute);
    _setResolving(true);
    try {
      final result = await EventVenueTimeService.resolve(
          zone: zone,
          startWall: isEnd ? null : wall,
          endWall: isEnd ? wall : null);
      if (!_current) return;
      final choices = (isEnd ? result.end : result.start)!;
      if (choices.isEmpty) {
        _invalidLocalFields.add(field);
        _showError(
            field, 'That time does not exist in $zone. Choose another time.');
        return;
      }
      final choice = choices.length == 1
          ? choices.single
          : await showDialog<EventVenueTime>(
              context: context,
              useRootNavigator: false,
              builder: (ctx) => SimpleDialog(
                      title: const Text('This time occurs twice'),
                      children: [
                        for (final instance in choices)
                          SimpleDialogOption(
                              onPressed: () => Navigator.pop(ctx, instance),
                              child: Text(
                                  eventVenueClockLabel(ctx, instance, zone))),
                      ]));
      if (choice == null || !_current) return;
      final previous = isEnd ? s.venueEnd : s.venueStart;
      final resolved = previous != null &&
              previous.offsetLabel == choice.offsetLabel &&
              eventWallMinute(previous.wallTime) ==
                  eventWallMinute(choice.wallTime)
          ? previous
          : choice;
      setState(() {
        if (isEnd) {
          s.end = resolved.instant;
          s.venueEnd = resolved;
        } else {
          s.start = resolved.instant;
          s.venueStart = resolved;
        }
        _invalidLocalFields.remove(field);
        _errors.remove(field);
      });
    } catch (error) {
      if (_current) {
        _invalidLocalFields.add(field);
        _showError(field, friendlyError(error));
      }
    } finally {
      if (_current) _setResolving(false);
    }
  }

  Future<void> _restoreStart() async {
    if (!_available) return;
    final s = widget.schedule;
    var venue = s.originalVenueStart;
    if (s.zone != null && s.zone != s.originalZone && s.originalStart != null) {
      _setResolving(true);
      try {
        final projected = await EventVenueTimeService.resolve(
            zone: s.zone!, startInstant: s.originalStart);
        venue = projected.start!.single;
      } catch (error) {
        if (_current) _showError('start_at', friendlyError(error));
        return;
      } finally {
        if (_current) _setResolving(false);
      }
    }
    if (!_current) return;
    setState(() {
      s.start = s.originalStart;
      s.venueStart = venue;
      _errors.remove('start_at');
      _invalidLocalFields.remove('start_at');
    });
  }

  Widget _field(bool isEnd) {
    final s = widget.schedule;
    final date = isEnd ? s.end : s.start;
    final field = isEnd ? 'end_at' : 'start_at';
    final locked = isEnd ? s.cancelled : s.startLocked(DateTime.now());
    final canEdit = !locked && _available;
    final error = _errors[field];
    final venue = isEnd ? s.venueEnd : s.venueStart;
    final local = date?.toLocal();
    final display = local == null
        ? (isEnd ? 'No end time set' : 'Choose a start time')
        : venue != null &&
                s.zone != null &&
                venue.instant.isAtSameMomentAs(date!)
            ? eventVenueClockLabel(context, venue, s.zone!)
            : '${eventClockDateTime(context, local)} · Device time (${local.timeZoneName})';
    return Card(
      key: isEnd ? _endKey : _startKey,
      child: ListTile(
        leading: Icon(isEnd ? Icons.event_available_outlined : Icons.schedule),
        title: Text(isEnd
            ? 'End time (optional)'
            : (s.isNew ? 'Date and time' : 'Start time')),
        subtitle:
            Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(display),
          if (locked)
            Text(s.cancelled
                ? 'Schedule locked for cancelled events.'
                : 'Start time locked after the event begins.'),
          if (error != null)
            Semantics(
                liveRegion: true,
                child: Text(error,
                    style:
                        TextStyle(color: Theme.of(context).colorScheme.error))),
        ]),
        onTap: canEdit ? () => _pick(isEnd) : null,
        trailing: !isEnd && !s.isNew && s._startChanged
            ? IconButton(
                tooltip: 'Restore saved start time',
                icon: const Icon(Icons.undo),
                onPressed: _available ? _restoreStart : null,
              )
            : isEnd &&
                    (date != null || _invalidLocalFields.contains(field)) &&
                    !locked
                ? IconButton(
                    tooltip: 'Clear end time',
                    icon: const Icon(Icons.close),
                    onPressed: canEdit
                        ? () => setState(() {
                              s.end = null;
                              s.venueEnd = null;
                              _errors.remove(field);
                              _invalidLocalFields.remove(field);
                            })
                        : null,
                  )
                : null,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.schedule;
    return Column(children: [
      Card(
          key: _zoneKey,
          child: ListTile(
              leading: const Icon(Icons.public),
              title: const Text('Venue time zone'),
              subtitle: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(s.zone ??
                        'Device time selected. Choose the venue’s zone to use its local clock.'),
                    if (s.start != null)
                      const Text(
                          'Changing the zone keeps the scheduled instants. Edit the dates or times to move the event.'),
                    if (_errors['venue_time_zone'] case final message?)
                      Semantics(
                          liveRegion: true,
                          child: Text(message,
                              style: TextStyle(
                                  color: Theme.of(context).colorScheme.error))),
                  ]),
              trailing: const Icon(Icons.edit_outlined),
              onTap: _available && !s.cancelled ? _editZone : null)),
      if (_resolving)
        const Semantics(
            liveRegion: true,
            label: 'Checking venue time',
            child: LinearProgressIndicator()),
      _field(false),
      _field(true),
    ]);
  }
}

class _VenueZoneDialog extends StatefulWidget {
  final String? current;
  const _VenueZoneDialog({this.current});
  @override
  State<_VenueZoneDialog> createState() => _VenueZoneDialogState();
}

class _VenueZoneDialogState extends State<_VenueZoneDialog> {
  late final _zone = TextEditingController(text: widget.current);
  String? _error;

  @override
  void dispose() {
    _zone.dispose();
    super.dispose();
  }

  void _preview() {
    final zone = _zone.text.trim();
    if (zone.isEmpty) {
      setState(() => _error = 'Enter a named time zone.');
      return;
    }
    Navigator.pop(context, zone);
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
          scrollable: true,
          title: const Text('Choose venue time zone'),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            TextField(
                controller: _zone,
                onChanged: (_) {
                  if (_error != null) setState(() => _error = null);
                },
                onSubmitted: (_) => _preview(),
                decoration: InputDecoration(
                    labelText: 'Time zone identifier',
                    hintText: 'Asia/Kolkata',
                    errorText: _error)),
            const SizedBox(height: 8),
            Wrap(spacing: 8, children: [
              for (final zone in const [
                'Asia/Kolkata',
                'Asia/Kathmandu',
                'Asia/Colombo',
                'UTC',
              ])
                ActionChip(
                    label: Text(zone),
                    onPressed: () {
                      _zone.text = zone;
                      if (_error != null) setState(() => _error = null);
                    }),
            ]),
          ]),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('Cancel')),
            FilledButton(
                onPressed: _preview, child: const Text('Preview zone')),
          ]);
}
