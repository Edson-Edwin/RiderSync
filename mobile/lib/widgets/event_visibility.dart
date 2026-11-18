import 'package:flutter/material.dart';

enum EventVisibility {
  public('PUBLIC', 'Public', 'Anyone can find this event in discovery.'),
  unlisted('UNLISTED', 'Unlisted',
      'Anyone with the event link can view it. It stays out of discovery.'),
  private('PRIVATE', 'Private',
      'Only the organizer and riders attending or on the waitlist can view it.');

  const EventVisibility(this.apiValue, this.label, this.description);

  final String apiValue;
  final String label;
  final String description;

  static EventVisibility? fromApi(Object? value) {
    for (final visibility in values) {
      if (visibility.apiValue == value) return visibility;
    }
    return null;
  }
}

class EventVisibilityField extends StatelessWidget {
  const EventVisibilityField({
    super.key,
    required this.value,
    required this.onChanged,
    this.requireSelection = false,
  });

  final EventVisibility? value;
  final ValueChanged<EventVisibility?>? onChanged;
  final bool requireSelection;

  @override
  Widget build(BuildContext context) =>
      DropdownButtonFormField<EventVisibility>(
        initialValue: value,
        isExpanded: true,
        decoration: InputDecoration(
          labelText: 'Event visibility',
          helperText: value?.description,
          helperMaxLines: 4,
        ),
        hint: const Text('Choose visibility', overflow: TextOverflow.ellipsis),
        items: [
          for (final option in EventVisibility.values)
            DropdownMenuItem(value: option, child: Text(option.label)),
        ],
        onChanged: onChanged,
        validator: (selected) => requireSelection && selected == null
            ? 'Choose an event visibility'
            : null,
      );
}
