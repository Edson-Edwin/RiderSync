import 'package:flutter/material.dart';

import '../core/errors/exceptions.dart';

/// The original instants determine the lifecycle and which PATCH fields changed.
class EventSchedule {
  EventSchedule([Map<String, dynamic>? event])
      : status = event?['status'] as String?,
        isNew = event == null,
        originalStart = _local(event?['start_at']),
        originalEnd = _local(event?['end_at']) {
    start = originalStart;
    end = originalEnd;
  }

  final String? status;
  final bool isNew;
  final DateTime? originalStart, originalEnd;
  DateTime? start, end;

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

  Map<String, dynamic> get payload => {
        if (isNew || _startChanged)
          'start_at': start?.toUtc().toIso8601String(),
        if (_endChanged) 'end_at': end?.toUtc().toIso8601String(),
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
      {super.key, required this.schedule, required this.enabled});
  final EventSchedule schedule;
  final bool enabled;

  @override
  State<EventScheduleFields> createState() => EventScheduleFieldsState();
}

class EventScheduleFieldsState extends State<EventScheduleFields> {
  final _startKey = GlobalKey(), _endKey = GlobalKey();
  final _errors = <String, String>{};
  final _invalidLocalFields = <String>{};

  void _showError(String field, String message) {
    setState(() => _errors[field] = message);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final fieldContext =
          (field == 'start_at' ? _startKey : _endKey).currentContext;
      if (fieldContext != null) {
        Scrollable.ensureVisible(fieldContext, alignment: .3);
      }
    });
  }

  bool showApiError(Object e) {
    if (e is! ServerException ||
        !const {'start_at', 'end_at'}.contains(e.field)) {
      return false;
    }
    _showError(e.field!, e.message);
    return true;
  }

  bool validate() {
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
    final s = widget.schedule;
    final now = DateTime.now();
    final original = pickingEnd ? s.originalEnd : s.originalStart;
    final selected = (pickingEnd ? s.end ?? s.start : s.start) ?? now;
    final first = s.historical
        ? DateTime(selected.year < 1900 ? selected.year : 1900)
        : DateUtils.dateOnly(now);
    final horizon = now.add(Duration(days: s.isNew ? 730 : 3650));
    final last =
        s.historical ? now : (selected.isAfter(horizon) ? selected : horizon);
    final initial = selected.isBefore(first)
        ? first
        : (selected.isAfter(last) ? last : selected);
    final date = await showDatePicker(
        context: context,
        initialDate: initial,
        firstDate: first,
        lastDate: last);
    if (date == null || !mounted) return;
    final time = await showTimePicker(
        context: context, initialTime: TimeOfDay.fromDateTime(initial));
    if (time == null || !mounted) return;
    final field = pickingEnd ? 'end_at' : 'start_at';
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

  Widget _field(bool isEnd) {
    final s = widget.schedule;
    final date = isEnd ? s.end : s.start;
    final field = isEnd ? 'end_at' : 'start_at';
    final locked = isEnd ? s.cancelled : s.startLocked(DateTime.now());
    final canEdit = !locked && widget.enabled;
    final error = _errors[field];
    final localizations = MaterialLocalizations.of(context);
    final display = date == null
        ? (isEnd ? 'No end time set' : 'Choose a start time')
        : '${localizations.formatFullDate(date)} · ${TimeOfDay.fromDateTime(date).format(context)} ${date.timeZoneName}';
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
                onPressed: widget.enabled
                    ? () => setState(() {
                          s.start = s.originalStart;
                          _errors.remove(field);
                          _invalidLocalFields.remove(field);
                        })
                    : null,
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
  Widget build(BuildContext context) =>
      Column(children: [_field(false), _field(true)]);
}
