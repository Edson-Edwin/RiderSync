import 'package:flutter/material.dart';

class EventCapacityField extends StatelessWidget {
  const EventCapacityField({
    super.key,
    required this.controller,
    required this.enabled,
    required this.onChanged,
    this.serverError,
    this.editing = false,
  });

  final TextEditingController controller;
  final bool enabled, editing;
  final VoidCallback onChanged;
  final String? serverError;

  static String? validate(String? input) {
    final text = input?.trim() ?? '';
    if (text.isEmpty) return null;
    final value = int.tryParse(text, radix: 10);
    if (!RegExp(r'^[0-9]+$').hasMatch(text) || value == null || value < 1) {
      return 'Enter a positive whole number';
    }
    if (value > 2147483647) return 'Enter 2,147,483,647 or fewer places.';
    return null;
  }

  @override
  Widget build(BuildContext context) =>
      ValueListenableBuilder<TextEditingValue>(
        valueListenable: controller,
        builder: (context, value, _) => Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextFormField(
              controller: controller,
              enabled: enabled,
              keyboardType: TextInputType.number,
              forceErrorText: serverError,
              decoration: InputDecoration(
                  labelText: editing ? 'Capacity' : 'Capacity (optional)',
                  helperText: editing
                      ? 'Leave blank for unlimited places. While free registration is open, new places go to waiting riders in order.'
                      : 'Leave blank for unlimited places.',
                  helperMaxLines: 4,
                  errorMaxLines: 3),
              validator: validate,
              onChanged: (_) => onChanged(),
            ),
            TextButton(
                onPressed: enabled && value.text.isNotEmpty
                    ? () {
                        controller.clear();
                        onChanged();
                      }
                    : null,
                child: Text(value.text.trim().isEmpty
                    ? 'Unlimited capacity'
                    : 'Set unlimited capacity')),
          ],
        ),
      );
}
