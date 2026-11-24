import 'dart:convert';
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../providers/app_providers.dart';
import '../services/api_service.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import '../widgets/ride_card.dart';
import '../models/ride_model.dart';
import '../models/ride_briefing.dart';
import '../widgets/ride_briefing_fields.dart';
import 'create_ride_screen.dart';
import 'offline_ride_packs_screen.dart';
import 'ride_details_screen.dart';
import 'invitations_screen.dart';
import 'clubs_screen.dart';

class RidesScreen extends ConsumerStatefulWidget {
  const RidesScreen({super.key});
  @override
  ConsumerState<RidesScreen> createState() => _RidesScreenState();
}

class _RidesScreenState extends ConsumerState<RidesScreen>
    with WidgetsBindingObserver {
  final _search = TextEditingController();
  Timer? _debounce;
  bool? _visible;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final visible = TickerMode.of(context);
    if (visible && _visible == false) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _visible == true) unawaited(_refresh());
      });
    }
    _visible = visible;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _visible == true) {
      unawaited(_refresh());
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _search.dispose();
    _debounce?.cancel();
    super.dispose();
  }

  Future<void> _refresh() async {
    ref.invalidate(dashboardStatsProvider);
    await ref.read(ridesProvider.notifier).refresh();
  }

  void _create() => Navigator.push(
      context, MaterialPageRoute(builder: (_) => const CreateRideScreen()));
  Future<void> _joinCode() async {
    final entry = await showDialog<({RideModel ride, String? status})>(
        context: context, builder: (_) => const _JoinCodeDialog());
    if (entry != null && mounted) {
      ref.invalidate(ridesProvider);
      ref.invalidate(dashboardStatsProvider);
      Navigator.push(
          context,
          MaterialPageRoute(
              builder: (_) => RideDetailsScreen(
                  ride: entry.ride, admissionStatus: entry.status)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final rides = ref.watch(ridesProvider);
    final stats = ref.watch(dashboardStatsProvider);
    final view = ref.watch(rideViewProvider);
    final paging = ref.read(ridesProvider.notifier);
    void invitations() => Navigator.push(
        context, MaterialPageRoute(builder: (_) => const InvitationsScreen()));
    return Material(
      color: AppTheme.rideCanvas,
      child: SafeArea(
          child: RefreshIndicator(
        onRefresh: _refresh,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.only(bottom: 24),
          children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              decoration: const BoxDecoration(
                  color: Colors.white,
                  border: Border(bottom: BorderSide(color: AppTheme.border))),
              child: Row(children: [
                Image.asset('assets/brand/logo.png',
                    width: 110,
                    height: 64,
                    fit: BoxFit.cover,
                    semanticLabel: 'RiderSync'),
                const Spacer(),
                IconButton(
                    tooltip: 'Ride invitations',
                    onPressed: invitations,
                    icon: const Icon(Icons.mail_outline, size: 22)),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 24, 20, 18),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('RIDERS / MANAGEMENT',
                        style: TextStyle(
                            fontFamily: 'PlusJakartaSans',
                            fontSize: 10,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 1.3,
                            color: AppTheme.muted)),
                    const SizedBox(height: 7),
                    Semantics(
                        header: true,
                        child: Text('Ride Management',
                            style: Theme.of(context).textTheme.displaySmall)),
                    const SizedBox(height: 10),
                    const Text(
                        'Plan, organize, and follow your team or solo rides across map routes with real-time telemetry.',
                        style: TextStyle(
                            fontSize: 13, height: 1.55, color: AppTheme.muted)),
                    const SizedBox(height: 4),
                    Wrap(spacing: 12, children: [
                      TextButton.icon(
                          onPressed: () => Navigator.push(
                              context,
                              MaterialPageRoute(
                                  builder: (_) =>
                                      const OfflineRidePacksScreen())),
                          icon:
                              const Icon(Icons.offline_pin_outlined, size: 17),
                          label: const Text('Offline ride packs')),
                      TextButton.icon(
                          onPressed: _create,
                          style: TextButton.styleFrom(
                              padding: EdgeInsets.zero,
                              foregroundColor: AppTheme.muted),
                          icon: const Icon(Icons.add, size: 17),
                          label: const Text('Plan a ride')),
                      TextButton.icon(
                          onPressed: invitations,
                          style: TextButton.styleFrom(
                              padding: EdgeInsets.zero,
                              foregroundColor: AppTheme.muted),
                          icon: const Icon(Icons.send_outlined, size: 15),
                          label: const Text('Invites')),
                      TextButton.icon(
                          onPressed: () => Navigator.push(
                              context,
                              MaterialPageRoute(
                                  builder: (_) => const ClubsScreen())),
                          icon: const Icon(Icons.groups_outlined, size: 17),
                          label: const Text('Riding clubs')),
                    ]),
                    const SizedBox(height: 8),
                    ClipRRect(
                        borderRadius: BorderRadius.circular(16),
                        child: Image.asset('assets/brand/ride-hero.jpg',
                            height: 110,
                            width: double.infinity,
                            fit: BoxFit.cover,
                            semanticLabel:
                                'Mountain landscape from RiderSync rides dashboard')),
                    const SizedBox(height: 16),
                    stats.when(
                      data: (s) => Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            LayoutBuilder(builder: (context, constraints) {
                              final width = (constraints.maxWidth - 12) / 2;
                              final minutes = s.totalDurationSeconds ~/ 60;
                              final duration = minutes >= 60
                                  ? '${minutes ~/ 60}h ${minutes % 60}m'
                                  : '${minutes}m';
                              return Wrap(
                                  spacing: 12,
                                  runSpacing: 12,
                                  children: [
                                    SizedBox(
                                        width: width,
                                        child: _Metric(
                                            '${s.totalRides}',
                                            'TOTAL RIDES',
                                            Icons.place_outlined)),
                                    SizedBox(
                                        width: width,
                                        child: _Metric(
                                            '${s.upcomingRides}',
                                            'UPCOMING RIDES',
                                            Icons.navigation_outlined)),
                                    SizedBox(
                                        width: width,
                                        child: _Metric(
                                            duration,
                                            'TOTAL DURATION',
                                            Icons.schedule_outlined)),
                                    SizedBox(
                                        width: width,
                                        child: _Metric(
                                            '${(s.totalDistanceMeters / 1000).round()} km',
                                            'TOTAL DISTANCE',
                                            Icons.landscape_outlined)),
                                  ]);
                            }),
                            if (s.activeRides > 0 || s.overdueRides > 0)
                              Padding(
                                  padding: const EdgeInsets.only(top: 8),
                                  child: Text([
                                    if (s.activeRides > 0)
                                      '${s.activeRides} active',
                                    if (s.overdueRides > 0)
                                      '${s.overdueRides} overdue and unstarted',
                                  ].join(' · '))),
                          ]),
                      loading: () =>
                          const LinearProgressIndicator(minHeight: 2),
                      error: (_, __) => TextButton.icon(
                          onPressed: () =>
                              ref.invalidate(dashboardStatsProvider),
                          icon: const Icon(Icons.refresh, size: 18),
                          label: const Text('Reload ride statistics')),
                    ),
                  ]),
            ),
            Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: Card(
                  clipBehavior: Clip.antiAlias,
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        SingleChildScrollView(
                          scrollDirection: Axis.horizontal,
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          child: Row(children: [
                            for (final entry in {
                              'upcoming': 'Upcoming Rides',
                              'mine': 'My Rides',
                              'active': 'Active Rides',
                              'overdue': 'Overdue Rides',
                              'history': 'Past History',
                              'all': 'All rides'
                            }.entries)
                              Padding(
                                  padding: const EdgeInsets.only(right: 22),
                                  child: Semantics(
                                    selected: view == entry.key,
                                    child: InkWell(
                                      onTap: () => ref
                                          .read(rideViewProvider.notifier)
                                          .state = entry.key,
                                      child: Container(
                                        constraints:
                                            const BoxConstraints(minHeight: 52),
                                        alignment: Alignment.center,
                                        decoration: BoxDecoration(
                                            border: Border(
                                                bottom: BorderSide(
                                                    color: view == entry.key
                                                        ? AppTheme.ink
                                                        : Colors.transparent,
                                                    width: 2))),
                                        child: Text(entry.value,
                                            style: TextStyle(
                                                fontSize: 13,
                                                fontWeight: FontWeight.w600,
                                                color: view == entry.key
                                                    ? AppTheme.ink
                                                    : AppTheme.muted)),
                                      ),
                                    ),
                                  )),
                          ]),
                        ),
                        const Divider(height: 1),
                        Padding(
                            padding: const EdgeInsets.all(14),
                            child: TextField(
                              controller: _search,
                              onChanged: (s) {
                                _debounce?.cancel();
                                _debounce = Timer(
                                    const Duration(milliseconds: 350),
                                    () => ref
                                        .read(ridesProvider.notifier)
                                        .setSearch(s.trim()));
                              },
                              decoration: const InputDecoration(
                                  hintText: 'Search rides...',
                                  prefixIcon: Icon(Icons.search, size: 19)),
                            )),
                        rides.when(
                          loading: () => const LoadingPanel(),
                          error: (e, _) => StatePanel(
                              icon: Icons.wifi_off,
                              title: 'Couldn’t load rides',
                              message: friendlyError(e),
                              onAction: _refresh),
                          data: (items) => items.isEmpty
                              ? StatePanel(
                                  title: 'No rides found',
                                  message: _search.text.isNotEmpty
                                      ? 'Try matching a different title or location.'
                                      : switch (view) {
                                          'active' =>
                                            'Live rides appear here once the organizer starts them.',
                                          'overdue' =>
                                            'Past departures appear here while they are still waiting to start.',
                                          _ =>
                                            'Plan a new ride to populate your dashboard.',
                                        },
                                  actionLabel: 'Plan a new ride',
                                  onAction: _create)
                              : Column(children: [
                                  for (final ride in items)
                                    Padding(
                                        padding: const EdgeInsets.fromLTRB(
                                            12, 0, 12, 10),
                                        child: RideCard(
                                            ride: ride,
                                            onTap: () => Navigator.push(
                                                context,
                                                MaterialPageRoute(
                                                    builder: (_) =>
                                                        RideDetailsScreen(
                                                            ride: ride))))),
                                ]),
                        ),
                        if (paging.page > 0 || paging.hasNext)
                          Padding(
                            padding: const EdgeInsets.all(14),
                            child: Wrap(
                                alignment: WrapAlignment.spaceBetween,
                                spacing: 12,
                                runSpacing: 8,
                                children: [
                                  OutlinedButton.icon(
                                      onPressed: rides.isLoading ||
                                              paging.page == 0
                                          ? null
                                          : () =>
                                              paging.setPage(paging.page - 1),
                                      icon: const Icon(Icons.arrow_back,
                                          size: 16),
                                      label: const Text('Previous')),
                                  OutlinedButton.icon(
                                      onPressed: rides.isLoading ||
                                              !paging.hasNext
                                          ? null
                                          : () =>
                                              paging.setPage(paging.page + 1),
                                      icon: const Icon(Icons.arrow_forward,
                                          size: 16),
                                      label: const Text('Next')),
                                ]),
                          ),
                      ]),
                )),
            Padding(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
                child: OutlinedButton.icon(
                    onPressed: _joinCode,
                    icon: const Icon(Icons.key_outlined, size: 18),
                    label: const Text('Join by code'))),
          ],
        ),
      )),
    );
  }
}

class _Metric extends StatelessWidget {
  final String value, label;
  final IconData icon;
  const _Metric(this.value, this.label, this.icon);
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
            color: Colors.white,
            border: Border.all(color: AppTheme.border),
            borderRadius: BorderRadius.circular(15),
            boxShadow: const [
              BoxShadow(
                  color: Color(0x06121828),
                  blurRadius: 10,
                  offset: Offset(0, 3))
            ]),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(
                padding: const EdgeInsets.all(7),
                decoration: BoxDecoration(
                    color: AppTheme.surfaceSubtle,
                    borderRadius: BorderRadius.circular(9)),
                child: Icon(icon, size: 17, color: AppTheme.ink)),
            const SizedBox(width: 9),
            Expanded(
                child: Text(label,
                    style: const TextStyle(
                        fontSize: 9,
                        fontWeight: FontWeight.w600,
                        letterSpacing: .5,
                        height: 1.4,
                        color: AppTheme.muted))),
          ]),
          const SizedBox(height: 9),
          Text(value,
              style: const TextStyle(
                  fontFamily: 'PlusJakartaSans',
                  fontSize: 23,
                  height: 1.2,
                  letterSpacing: -.8,
                  fontWeight: FontWeight.w700,
                  color: AppTheme.ink)),
        ]),
      );
}

class _JoinCodeDialog extends StatefulWidget {
  const _JoinCodeDialog();
  @override
  State<_JoinCodeDialog> createState() => _JoinCodeDialogState();
}

class _JoinCodeDialogState extends State<_JoinCodeDialog> {
  final _code = TextEditingController();
  RideModel? _preview;
  bool _busy = false;
  String? _error;
  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  String _joinPlan(RideModel r) => jsonEncode([
        r.id,
        r.title,
        r.status,
        r.date?.toUtc().toIso8601String(),
        r.departureMode,
        for (final k in (r.briefing.keys.toList()..sort())) [k, r.briefing[k]],
        for (final w in r.waypoints)
          [
            w.order,
            w.name,
            w.latitude,
            w.longitude,
            for (final k in (w.stopPlan.keys.toList()..sort()))
              [k, w.stopPlan[k]]
          ]
      ]);
  Future<void> _join() async {
    if (_code.text.trim().isEmpty) {
      setState(() => _error = 'Enter your invitation code.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final preview = _preview;
      if (preview == null) {
        final ride = await ApiService.previewByCode(_code.text);
        if (mounted) setState(() => _preview = ride);
      } else {
        final current = await ApiService.previewByCode(_code.text);
        if (!mounted) return;
        if (current.status == 'CANCELLED' ||
            _joinPlan(current) != _joinPlan(preview)) {
          setState(() {
            _preview = current;
            _error = current.status == 'CANCELLED'
                ? 'The organizer cancelled this ride.'
                : 'The ride plan changed. Review it before joining.';
          });
          return;
        }
        final result = await ApiService.joinByCode(_code.text);
        if (result['ride_id'] != preview.id) {
          throw Exception('The ride code changed. Reopen the preview.');
        }
        final status = result['status'];
        if (mounted) {
          Navigator.pop(context, (
            ride: preview,
            status: ['REQUESTED', 'WAITLISTED'].contains(status)
                ? status as String
                : null
          ));
        }
      }
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
          scrollable: true,
          title: const Text('Join your people'),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            const Text('Enter the ride code shared by your organizer.'),
            const SizedBox(height: 16),
            TextField(
                controller: _code,
                onChanged: (_) {
                  if (_preview != null) setState(() => _preview = null);
                },
                enabled: !_busy,
                autofocus: true,
                textInputAction: TextInputAction.go,
                onSubmitted: (_) {
                  if (!_busy) _join();
                },
                autocorrect: false,
                enableSuggestions: false,
                decoration:
                    InputDecoration(labelText: 'Ride code', errorText: _error)),
            if (_preview != null) ...[
              Text(_preview!.title,
                  style: Theme.of(context).textTheme.titleMedium),
              if (_preview!.status == 'CANCELLED') const Text('Ride cancelled'),
              Text(rideDepartureLabel(_preview!)),
              if (_preview!.waypoints.isNotEmpty)
                Text('Meeting point: ${_preview!.waypoints.first.name}'),
              if (_preview!.briefing.isNotEmpty)
                BriefingSummary(_preview!.briefing),
              for (final p
                  in _preview!.waypoints.where((p) => p.stopPlan.isNotEmpty))
                Text('${p.name} · ${stopPlanSummary(p.stopPlan)}'),
            ]
          ]),
          actions: [
            TextButton(
                onPressed: _busy ? null : () => Navigator.pop(context),
                child: const Text('Cancel')),
            FilledButton(
                onPressed:
                    _busy || _preview?.status == 'CANCELLED' ? null : _join,
                child: Text(_busy
                    ? 'Please wait…'
                    : _preview == null
                        ? 'Preview ride'
                        : _preview!.briefing['approval_policy'] ==
                                'APPROVAL_REQUIRED'
                            ? 'Request to join'
                            : 'Join ride'))
          ]);
}
