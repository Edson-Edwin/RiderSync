import 'package:flutter/material.dart';

import '../core/errors/exceptions.dart';
import 'event_venue.dart';

final _whitespace = RegExp(r'\p{White_Space}', unicode: true);

/// Match Go's strings.TrimSpace, including NEL and excluding the byte-order mark.
String trimEventText(String value) {
  var start = 0, end = value.length;
  while (start < end && _whitespace.matchAsPrefix(value, start) != null) {
    start++;
  }
  while (end > start && _whitespace.matchAsPrefix(value, end - 1) != null) {
    end--;
  }
  return value.substring(start, end);
}

String? eventTextError(String field, String? value) {
  final length = trimEventText(value ?? '').runes.length;
  return switch (field) {
    'title' when length < 3 || length > 200 =>
      'Use 3 to 200 characters for the event name.',
    'description' when length < 10 =>
      'Describe your event in at least 10 characters.',
    'location_name' when length < 1 || length > 255 =>
      'Use 1 to 255 characters for the venue name.',
    _ => null,
  };
}

/// Scroll to the first invalid control even on a long organizer form.
bool validateEventForm(FormState form) {
  final invalid = form.validateGranularly();
  if (invalid.isEmpty) return true;
  final field = invalid.first;
  WidgetsBinding.instance.addPostFrameCallback((_) {
    if (field.mounted) Scrollable.ensureVisible(field.context, alignment: .3);
  });
  return false;
}

class EventTextFields extends StatelessWidget {
  const EventTextFields(
      {super.key,
      required this.title,
      required this.description,
      required this.descriptionLabel,
      required this.enabled,
      required this.onChanged,
      this.serverError});
  final TextEditingController title, description;
  final String descriptionLabel;
  final bool enabled;
  final ValueChanged<String> onChanged;
  final ServerException? serverError;

  @override
  Widget build(BuildContext context) => Column(children: [
        for (final field in ['title', 'description']) ...[
          if (field == 'description') const SizedBox(height: 12),
          TextFormField(
            controller: field == 'title' ? title : description,
            enabled: enabled,
            minLines: field == 'title' ? 1 : 3,
            maxLines: field == 'title' ? 1 : 6,
            decoration: InputDecoration(
                labelText: field == 'title' ? 'Event name' : descriptionLabel,
                errorMaxLines: 3),
            validator: (value) => eventTextError(field, value),
            forceErrorText:
                serverError?.field == field ? serverError?.message : null,
            onChanged: (_) => onChanged(field),
          ),
        ],
      ]);
}

class EventVenueField extends StatelessWidget {
  const EventVenueField(
      {super.key,
      required this.name,
      required this.latitude,
      required this.longitude,
      required this.child,
      this.serverError,
      this.nameHasInput = false});
  final String? name;
  final Object? latitude, longitude;
  final Widget child;
  final ServerException? serverError;
  final bool nameHasInput;

  static const fields = {'location_name', 'latitude', 'longitude'};
  @override
  Widget build(BuildContext context) {
    final field = serverError?.field;
    return FormField<void>(
      forceErrorText:
          fields.contains(field) && !(nameHasInput && field == 'location_name')
              ? serverError?.message
              : null,
      validator: (_) {
        if (name == null && latitude == null && longitude == null) {
          return 'Choose a venue.';
        }
        return (nameHasInput ? null : eventTextError('location_name', name)) ??
            eventPinError(latitude, longitude);
      },
      builder: (state) =>
          Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        child,
        if (state.hasError)
          Semantics(
              liveRegion: true,
              child: Text(state.errorText!,
                  style:
                      TextStyle(color: Theme.of(context).colorScheme.error))),
      ]),
    );
  }
}
