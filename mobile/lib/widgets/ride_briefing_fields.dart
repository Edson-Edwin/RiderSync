import 'package:flutter/material.dart';
import '../models/ride_briefing.dart';
import '../core/errors/exceptions.dart';
import 'app_ui.dart';
import 'event_schedule.dart';

class BriefingSummary extends StatelessWidget {
  final Map<String, dynamic> briefing;
  const BriefingSummary(this.briefing, {super.key});
  @override
  Widget build(BuildContext context) {
    final at =
        DateTime.tryParse(briefing['estimated_return_at'] as String? ?? '');
    final lines = [
      for (final field in briefingChoices.entries)
        if (field.value.containsKey(briefing[field.key]))
          '${briefingLabels[field.key]}: ${field.value[briefing[field.key]]}',
      if (at != null) 'Estimated return: ${shortDate(at)} (local time)',
      if (briefing['participant_cap'] != null)
        "Up to ${briefing['participant_cap']} riders, including the owner",
      if (briefing['required_gear'] != null)
        "Required gear: ${briefing['required_gear']}",
    ];
    return Text(lines.join('\n'));
  }
}

class BriefingEditor extends StatefulWidget {
  final Map<String, dynamic> original;
  final DateTime departure;
  final DateTime Function() now;
  final Future<({Map<String, dynamic> briefing, DateTime departure})>
      Function()? reload;
  final Future<void> Function(Map<String, dynamic> draft)? onSave;
  final ValueChanged<Map<String, dynamic>>? onDraft;
  const BriefingEditor(
      {super.key,
      required this.original,
      required this.departure,
      this.onSave,
      this.onDraft,
      this.reload,
      this.now = DateTime.now});
  @override
  State<BriefingEditor> createState() => _BriefingEditorState();
}

class _BriefingEditorState extends State<BriefingEditor> {
  final _form = GlobalKey<FormState>();
  late final Map<String, dynamic> _draft = {...widget.original};
  late final _cap =
      TextEditingController(text: _draft['participant_cap']?.toString() ?? '');
  late final _gear = TextEditingController(text: _draft['required_gear'] ?? '');
  String? _error;
  bool _busy = false, _conflict = false;
  int _version = 0;
  late DateTime _departure = widget.departure;
  late Map<String, dynamic> _original = widget.original;
  @override
  void dispose() {
    _cap.dispose();
    _gear.dispose();
    super.dispose();
  }

  void _draftChanged() {
    widget.onDraft?.call({
      ..._draft,
      'participant_cap': _cap.text,
      'required_gear': _gear.text
    }..removeWhere((k, v) => v == null || v == ''));
  }

  Future<void> _returnTime() async {
    final existing =
        DateTime.tryParse(_draft['estimated_return_at'] ?? '')?.toLocal();
    final now = widget.now();
    final start = (_departure.isAfter(now) ? _departure : now).toLocal();
    final initial = existing != null && !existing.isBefore(start)
        ? existing
        : start.add(const Duration(hours: 4));
    final end = DateTime(initial.year + 5);
    final day = await showDatePicker(
        context: context,
        initialDate: initial,
        firstDate: DateUtils.dateOnly(start),
        lastDate: end);
    if (day == null || !mounted) return;
    final time = await showTimePicker(
        context: context, initialTime: TimeOfDay.fromDateTime(initial));
    if (time == null || !mounted) return;
    final at = EventSchedule.resolveLocalMinute(day, time, existing);
    setState(() {
      if (at == null) {
        _error = 'That local return time does not exist.';
      } else {
        _draft['estimated_return_at'] = at.toUtc().toIso8601String();
        _error = returnTimeError(_draft, _departure);
      }
    });
    _draftChanged();
  }

  Future<void> _save() async {
    if (_busy || !_form.currentState!.validate()) return;
    final changedReturn =
        _draft['estimated_return_at'] != _original['estimated_return_at'];
    final error = returnTimeError(
        _draft,
        changedReturn && widget.now().isAfter(_departure)
            ? widget.now()
            : _departure);
    if (error != null) {
      setState(() => _error = error);
      return;
    }
    _draft['participant_cap'] = int.tryParse(_cap.text.trim());
    _draft['required_gear'] =
        _gear.text.trim().isEmpty ? null : _gear.text.trim();
    final result = {..._draft}..removeWhere((k, v) => v == null);
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.onSave?.call(result);
      if (mounted) Navigator.pop(context, result);
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = friendlyError(e);
          _conflict = e is ServerException &&
              e.statusCode == 409 &&
              widget.reload != null;
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _reload() async {
    setState(() => _busy = true);
    try {
      final current = await widget.reload!();
      if (!mounted) return;
      setState(() {
        _original = current.briefing;
        _departure = current.departure;
        _draft
          ..clear()
          ..addAll(_original);
        _cap.text = _draft['participant_cap']?.toString() ?? '';
        _gear.text = _draft['required_gear'] ?? '';
        _error = null;
        _conflict = false;
        _version++;
      });
    } catch (error) {
      if (mounted) setState(() => _error = friendlyError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Ride briefing')),
      body: Form(
          key: _form,
          child: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final field in briefingChoices.entries)
                      Padding(
                          padding: const EdgeInsets.only(bottom: 12),
                          child: DropdownButtonFormField<String>(
                              key: ValueKey('${field.key}-$_version'),
                              isExpanded: true,
                              initialValue:
                                  field.value.containsKey(_draft[field.key])
                                      ? _draft[field.key]
                                      : '',
                              decoration: InputDecoration(
                                  labelText: briefingLabels[field.key]),
                              items: [
                                const DropdownMenuItem(
                                    value: '', child: Text('Unspecified')),
                                for (final entry in field.value.entries)
                                  DropdownMenuItem(
                                      value: entry.key,
                                      child: Text(entry.value))
                              ],
                              onChanged: _busy
                                  ? null
                                  : (v) {
                                      setState(() => _draft[field.key] =
                                          (v ?? '').isEmpty ? null : v);
                                      _draftChanged();
                                    })),
                    TextFormField(
                        controller: _cap,
                        onChanged: (_) => _draftChanged(),
                        enabled: !_busy,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(
                            labelText: 'Rider limit (including owner)',
                            hintText: 'No limit'),
                        validator: (v) {
                          final value = (v ?? '').trim();
                          if (value.isEmpty) return null;
                          final n = int.tryParse(value);
                          return RegExp(r'^[0-9]+$').hasMatch(value) &&
                                  n != null &&
                                  n >= 1 &&
                                  n <= 2147483647
                              ? null
                              : 'Enter a positive whole number.';
                        }),
                    TextFormField(
                        controller: _gear,
                        onChanged: (_) => _draftChanged(),
                        enabled: !_busy,
                        maxLength: 300,
                        validator: (v) => (v ?? '').trim().length > 300
                            ? 'Use at most 300 characters.'
                            : null,
                        decoration:
                            const InputDecoration(labelText: 'Required gear')),
                    ListTile(
                        contentPadding: EdgeInsets.zero,
                        onTap: _busy ? null : _returnTime,
                        title: const Text('Estimated return'),
                        subtitle: Text(_draft['estimated_return_at'] == null
                            ? 'Choose local date and time'
                            : shortDate(DateTime.tryParse(
                                _draft['estimated_return_at']))),
                        trailing: _draft['estimated_return_at'] == null
                            ? null
                            : IconButton(
                                tooltip: 'Clear estimated return',
                                onPressed: _busy
                                    ? null
                                    : () => setState(() {
                                          _draft.remove('estimated_return_at');
                                          _draftChanged();
                                          _error = null;
                                        }),
                                icon: const Icon(Icons.close))),
                    if (_error != null)
                      Semantics(liveRegion: true, child: Text(_error!)),
                    if (_conflict)
                      OutlinedButton(
                          onPressed: _busy ? null : _reload,
                          child: const Text(
                              'Discard draft and load latest briefing')),
                    FilledButton(
                        onPressed: _busy || _conflict ? null : _save,
                        child: Text(_busy ? 'Saving…' : 'Save briefing')),
                  ]))));
}

Future<Map<String, dynamic>?> editStopPlan(
    BuildContext context, Map<String, dynamic> original,
    {ValueChanged<Map<String, dynamic>>? onDraft}) {
  final form = GlobalKey<FormState>();
  String kind = original['kind'] ?? '',
      dwell = original['dwell_minutes']?.toString() ?? '',
      facilities = original['facilities'] ?? '';
  void changed() => onDraft?.call({
        if (kind.isNotEmpty) 'kind': kind,
        if (dwell.isNotEmpty) 'dwell_minutes': dwell,
        if (facilities.isNotEmpty) 'facilities': facilities
      });
  return showDialog<Map<String, dynamic>>(
      context: context,
      builder: (ctx) => AlertDialog(
              title: const Text('Stop plan'),
              scrollable: true,
              content: Form(
                  key: form,
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    DropdownButtonFormField<String>(
                        initialValue: stopKinds.containsKey(kind) ? kind : '',
                        decoration:
                            const InputDecoration(labelText: 'Stop type'),
                        items: [
                          const DropdownMenuItem(
                              value: '', child: Text('Unspecified')),
                          for (final k in stopKinds.entries)
                            DropdownMenuItem(value: k.key, child: Text(k.value))
                        ],
                        onChanged: (v) {
                          kind = v ?? '';
                          changed();
                        }),
                    TextFormField(
                        initialValue: dwell,
                        decoration:
                            const InputDecoration(labelText: 'Planned minutes'),
                        keyboardType: TextInputType.number,
                        onChanged: (v) {
                          dwell = v;
                          changed();
                        },
                        validator: (v) {
                          final raw = (v ?? '').trim();
                          if (raw.isEmpty) return null;
                          final n = int.tryParse(raw);
                          return RegExp(r'^[0-9]+$').hasMatch(raw) &&
                                  n != null &&
                                  n >= 0 &&
                                  n <= 1440
                              ? null
                              : 'Enter 0 to 1440 whole minutes.';
                        }),
                    TextFormField(
                        initialValue: facilities,
                        decoration:
                            const InputDecoration(labelText: 'Facilities'),
                        maxLength: 200,
                        validator: (v) => (v ?? '').trim().length > 200
                            ? 'Use at most 200 characters.'
                            : null,
                        onChanged: (v) {
                          facilities = v;
                          changed();
                        }),
                  ])),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(ctx),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () {
                      if (form.currentState!.validate()) {
                        Navigator.pop(ctx, <String, dynamic>{
                          if (kind.isNotEmpty) 'kind': kind,
                          if (dwell.isNotEmpty)
                            'dwell_minutes': int.parse(dwell.trim()),
                          if (facilities.isNotEmpty) 'facilities': facilities
                        });
                      }
                    },
                    child: const Text('Save stop'))
              ]));
}
