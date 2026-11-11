import 'package:flutter/material.dart';
import 'app_ui.dart';

class FormFieldSpec {
  final String keyName, label;
  final bool numeric, optional;
  final String? value;
  const FormFieldSpec(this.keyName, this.label,
      {this.numeric = false, this.optional = false, this.value});
}

class EntityForm extends StatefulWidget {
  final String title;
  final List<FormFieldSpec> fields;
  final Future<void> Function(Map<String, dynamic>) onSave;
  final bool includeEmptyOptionalFields;
  const EntityForm(
      {super.key,
      required this.title,
      required this.fields,
      required this.onSave,
      this.includeEmptyOptionalFields = false});
  @override
  State<EntityForm> createState() => _EntityFormState();
}

class _EntityFormState extends State<EntityForm> {
  final _form = GlobalKey<FormState>();
  late final _controllers = {
    for (final field in widget.fields)
      field.keyName: TextEditingController(text: field.value)
  };
  bool _busy = false;
  String? _error;
  @override
  void dispose() {
    for (final c in _controllers.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.onSave({
        for (final f in widget.fields)
          if (_controllers[f.keyName]!.text.trim().isNotEmpty ||
              !f.optional ||
              widget.includeEmptyOptionalFields)
            f.keyName: _controllers[f.keyName]!.text.trim()
      });
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Padding(
      padding: EdgeInsets.fromLTRB(
          24, 0, 24, MediaQuery.viewInsetsOf(context).bottom + 24),
      child: SingleChildScrollView(
          child: Form(
              key: _form,
              child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(widget.title,
                        style: Theme.of(context).textTheme.titleLarge),
                    const SizedBox(height: 22),
                    for (final f in widget.fields)
                      Padding(
                          padding: const EdgeInsets.only(bottom: 16),
                          child: TextFormField(
                              controller: _controllers[f.keyName],
                              keyboardType: f.numeric
                                  ? TextInputType.number
                                  : f.keyName.contains('phone')
                                      ? TextInputType.phone
                                      : TextInputType.text,
                              maxLength: 150,
                              decoration: InputDecoration(
                                  labelText:
                                      '${f.label}${f.optional ? ' (optional)' : ''}',
                                  counterText: ''),
                              validator: (value) {
                                final s = value?.trim() ?? '';
                                if (s.isEmpty) {
                                  return f.optional
                                      ? null
                                      : 'Enter ${f.label.toLowerCase()}';
                                }
                                if (f.numeric &&
                                    (int.tryParse(s) == null ||
                                        int.parse(s) <= 0)) {
                                  return 'Enter a positive whole number';
                                }
                                if (f.keyName == 'year' &&
                                    (int.parse(s) < 1900 ||
                                        int.parse(s) >
                                            DateTime.now().year + 1)) {
                                  return 'Enter a valid model year';
                                }
                                if (f.keyName.contains('phone') &&
                                    s.replaceAll(RegExp(r'\D'), '').length <
                                        7) {
                                  return 'Enter a valid phone number';
                                }
                                return null;
                              })),
                    if (_error != null)
                      Padding(
                          padding: const EdgeInsets.only(bottom: 16),
                          child: Text(_error!,
                              style: TextStyle(
                                  color: Theme.of(context).colorScheme.error))),
                    FilledButton(
                        onPressed: _busy ? null : _save,
                        child: Text(_busy ? 'Saving…' : 'Save'))
                  ]))));
}

Future<bool> confirmRemoval(BuildContext context, String title) async =>
    await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: Text(title),
                content: const Text('You can add it again later.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Keep it')),
                  FilledButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      child: const Text('Remove'))
                ])) ??
    false;
