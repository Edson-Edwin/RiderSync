import 'package:flutter/material.dart';
import '../services/rental_service.dart';
import 'app_ui.dart';
import 'event_schedule.dart';

Future<DateTime?> pickRentalTime(BuildContext context,
    {required bool pickup,
    required DateTime now,
    DateTime? start,
    DateTime? current}) async {
  final local = now.toLocal();
  final earliest = local.add(RentalService.pickupLeadTime);
  final first =
      pickup || start == null || start.isBefore(earliest) ? earliest : start;
  final selected = current != null && !current.isBefore(first)
      ? current
      : (pickup
          ? local.add(const Duration(hours: 1))
          : first.add(const Duration(days: 1)));
  final last = DateTime(
      selected.year > local.year + 3 ? selected.year : local.year + 3, 12, 31);
  final initial = selected;
  final day = await showDatePicker(
      context: context,
      currentDate: local,
      initialDate: initial,
      firstDate: DateUtils.dateOnly(first),
      lastDate: last);
  if (day == null || !context.mounted) return null;
  final time = await showTimePicker(
      context: context, initialTime: TimeOfDay.fromDateTime(initial));
  if (time == null || !context.mounted) return null;
  final value = EventSchedule.resolveLocalMinute(day, time, current);
  if (value == null)
    showMessage(
        context, 'That local time does not exist. Choose another time.');
  return value;
}
