import 'package:flutter/material.dart';
import '../theme/app_theme.dart';
import '../models/ride_model.dart';

String friendlyError(Object error) =>
    error.toString().replaceFirst(RegExp(r'^\w*Exception:\s*'), '');
void showMessage(BuildContext context, Object message) =>
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(friendlyError(message))));
String rideDepartureLabel(RideModel ride) => ride.departureMode == 'IMMEDIATE'
    ? 'Immediate departure'
    : shortDate(ride.date);

String rideStatusLabel(RideModel ride) => switch (ride.scheduleState) {
      RideScheduleState.upcoming => 'Upcoming',
      RideScheduleState.immediate => 'Ready to start',
      RideScheduleState.overdue => 'Overdue · Waiting to start',
      RideScheduleState.unscheduled => 'Departure unscheduled',
      RideScheduleState.active => 'Live ride',
      RideScheduleState.completed => 'Completed',
      RideScheduleState.cancelled => 'Cancelled',
      RideScheduleState.unknown => ride.status.toLowerCase(),
    };

String shortDate(DateTime? date) {
  if (date == null) return 'Date to be decided';
  final local = date.toLocal();
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec'
  ];
  return '${local.day} ${months[local.month - 1]} · ${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
}

class Entrance extends StatelessWidget {
  final Widget child;
  const Entrance({super.key, required this.child});
  @override
  Widget build(BuildContext context) {
    if (MediaQuery.disableAnimationsOf(context)) return child;
    return TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: const Duration(milliseconds: 320),
        curve: Curves.easeOutCubic,
        builder: (context, value, child) => Opacity(
            opacity: value,
            child: Transform.translate(
                offset: Offset(0, 14 * (1 - value)), child: child)),
        child: child);
  }
}

class PageHeading extends StatelessWidget {
  final String eyebrow, title;
  final String? subtitle;
  final Widget? action;
  const PageHeading(
      {super.key,
      required this.eyebrow,
      required this.title,
      this.subtitle,
      this.action});
  @override
  Widget build(BuildContext context) => Padding(
      padding: const EdgeInsets.fromLTRB(20, 24, 20, 20),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(eyebrow.toUpperCase(),
            style: const TextStyle(
                color: AppTheme.muted,
                fontSize: 11,
                letterSpacing: 1.3,
                fontWeight: FontWeight.w700)),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(
              child: Semantics(
                  header: true,
                  child: Text(title.replaceAll('\n', ' '),
                      style: Theme.of(context).textTheme.displaySmall))),
          if (action != null) ...[const SizedBox(width: 12), action!]
        ]),
        if (subtitle != null) ...[
          const SizedBox(height: 10),
          Text(subtitle!,
              style: const TextStyle(color: AppTheme.muted, height: 1.5))
        ],
      ]));
}

class StatePanel extends StatelessWidget {
  final IconData icon;
  final String title, message;
  final String? actionLabel;
  final VoidCallback? onAction;
  const StatePanel(
      {super.key,
      this.icon = Icons.route_outlined,
      required this.title,
      required this.message,
      this.actionLabel,
      this.onAction});
  @override
  Widget build(BuildContext context) => Padding(
      padding: const EdgeInsets.all(28),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Container(
            padding: const EdgeInsets.all(20),
            decoration: const BoxDecoration(
                color: AppTheme.surfaceSubtle, shape: BoxShape.circle),
            child: Icon(icon, color: AppTheme.muted, size: 30)),
        const SizedBox(height: 20),
        Text(title,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 8),
        Text(message,
            textAlign: TextAlign.center,
            style: const TextStyle(color: AppTheme.muted)),
        if (onAction != null) ...[
          const SizedBox(height: 20),
          OutlinedButton(
              onPressed: onAction, child: Text(actionLabel ?? 'Try again'))
        ],
      ]));
}

class LoadingPanel extends StatelessWidget {
  const LoadingPanel({super.key});
  @override
  Widget build(BuildContext context) => const Padding(
      padding: EdgeInsets.all(48),
      child: Center(
          child: CircularProgressIndicator(
              strokeWidth: 2, semanticsLabel: 'Loading')));
}

class StatusPill extends StatelessWidget {
  final String text;
  final bool active;
  const StatusPill(this.text, {super.key, this.active = false});
  @override
  Widget build(BuildContext context) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
          color: active ? AppTheme.lightTeal : AppTheme.surfaceSubtle,
          borderRadius: BorderRadius.circular(20)),
      child: Text(text,
          style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              color: active ? AppTheme.primaryTeal : AppTheme.muted)));
}

class RouteArtwork extends StatelessWidget {
  final bool dark;
  const RouteArtwork({super.key, this.dark = false});
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
      child: ClipRect(
          child: CustomPaint(
              painter: _RoutePainter(dark),
              size: const Size(double.infinity, 130))));
}

class _RoutePainter extends CustomPainter {
  final bool dark;
  _RoutePainter(this.dark);
  @override
  void paint(Canvas canvas, Size s) {
    final grid = Paint()
      ..color =
          (dark ? Colors.white : AppTheme.primaryTeal).withValues(alpha: 0.08)
      ..strokeWidth = 1
      ..style = PaintingStyle.stroke;
    for (double x = -s.height; x < s.width; x += 32) {
      canvas.drawLine(Offset(x, 0), Offset(x + s.height, s.height), grid);
    }
    for (double y = 0; y < s.height; y += 28) {
      canvas.drawLine(Offset(0, y), Offset(s.width, y), grid);
    }
    final path = Path()
      ..moveTo(s.width * .08, s.height * .75)
      ..cubicTo(s.width * .28, s.height * .7, s.width * .18, s.height * .15,
          s.width * .43, s.height * .3)
      ..cubicTo(s.width * .7, s.height * .5, s.width * .65, s.height * .85,
          s.width * .9, s.height * .22);
    canvas.drawPath(
        path,
        Paint()
          ..color = (dark ? AppTheme.lime : AppTheme.primaryTeal)
              .withValues(alpha: .12)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 18);
    canvas.drawPath(
        path,
        Paint()
          ..color = dark ? AppTheme.lime : AppTheme.primaryTeal
          ..style = PaintingStyle.stroke
          ..strokeWidth = 3
          ..strokeCap = StrokeCap.round);
    for (final p in [
      Offset(s.width * .08, s.height * .75),
      Offset(s.width * .9, s.height * .22)
    ]) {
      canvas.drawCircle(
          p, 7, Paint()..color = dark ? AppTheme.lime : AppTheme.primaryTeal);
      canvas.drawCircle(
          p, 3, Paint()..color = dark ? AppTheme.darkTeal : Colors.white);
    }
  }

  @override
  bool shouldRepaint(covariant _RoutePainter oldDelegate) =>
      oldDelegate.dark != dark;
}
