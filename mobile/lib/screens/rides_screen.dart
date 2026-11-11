import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../providers/app_providers.dart';
import '../services/api_service.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import '../widgets/ride_card.dart';
import 'create_ride_screen.dart';
import 'ride_details_screen.dart';
import 'invitations_screen.dart';

class RidesScreen extends ConsumerStatefulWidget {
  const RidesScreen({super.key});
  @override
  ConsumerState<RidesScreen> createState() => _RidesScreenState();
}

class _RidesScreenState extends ConsumerState<RidesScreen> {
  final _search = TextEditingController();
  Timer? _debounce;
  @override
  void dispose() {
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
    final ride = await showDialog(
        context: context, builder: (_) => const _JoinCodeDialog());
    if (ride != null && mounted) {
      ref.invalidate(ridesProvider);
      ref.invalidate(dashboardStatsProvider);
      Navigator.push(context,
          MaterialPageRoute(builder: (_) => RideDetailsScreen(ride: ride)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final rides = ref.watch(ridesProvider);
    final stats = ref.watch(dashboardStatsProvider);
    final profile = ref.watch(userProfileProvider).valueOrNull;
    final view = ref.watch(rideViewProvider);
    final paging = ref.read(ridesProvider.notifier);
    return SafeArea(
        child: RefreshIndicator(
            onRefresh: _refresh,
            child: ListView(
                padding: const EdgeInsets.only(bottom: 24),
                physics: const AlwaysScrollableScrollPhysics(),
                children: [
                  Entrance(
                      child: PageHeading(
                          eyebrow: 'RiderSync · ride together',
                          title: 'Find your\nnext adventure.',
                          subtitle: profile?.fullName == null
                              ? 'A good ride starts with good company.'
                              : 'Good to see you, ${profile!.fullName!.split(' ').first}.',
                          action: IconButton.filledTonal(
                              tooltip: 'Ride invitations',
                              onPressed: () => Navigator.push(
                                  context,
                                  MaterialPageRoute(
                                      builder: (_) =>
                                          const InvitationsScreen())),
                              icon: const Icon(Icons.mail_outline)))),
                  Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 20),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (MediaQuery.sizeOf(context).width >= 360) ...[
                              Container(
                                  padding: const EdgeInsets.all(18),
                                  decoration: BoxDecoration(
                                      color: AppTheme.darkTeal,
                                      borderRadius: BorderRadius.circular(20)),
                                  child: const Row(children: [
                                    Icon(Icons.route_rounded,
                                        color: AppTheme.lime, size: 28),
                                    SizedBox(width: 14),
                                    Expanded(
                                        child: Column(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                          Text('Take the scenic way.',
                                              style: TextStyle(
                                                  fontSize: 18,
                                                  fontWeight: FontWeight.w600,
                                                  color: Colors.white)),
                                          SizedBox(height: 4),
                                          Text('Your route. Your people.',
                                              style: TextStyle(
                                                  color: AppTheme.lightTeal,
                                                  fontSize: 13)),
                                        ])),
                                  ])),
                              const SizedBox(height: 18),
                            ],
                            stats.when(
                                data: (s) => Row(children: [
                                      Expanded(
                                          child: _Metric('${s.totalRides}',
                                              'rides together')),
                                      const SizedBox(width: 12),
                                      Expanded(
                                          child: _Metric(
                                              '${(s.totalDistanceMeters / 1000).round()}',
                                              'kilometres planned'))
                                    ]),
                                loading: () =>
                                    const LinearProgressIndicator(minHeight: 2),
                                error: (_, __) => TextButton.icon(
                                    onPressed: () =>
                                        ref.invalidate(dashboardStatsProvider),
                                    icon: const Icon(Icons.refresh, size: 18),
                                    label:
                                        const Text('Reload ride statistics'))),
                            const SizedBox(height: 22),
                            LayoutBuilder(builder: (context, constraints) {
                              final stacked = constraints.maxWidth < 350 ||
                                  MediaQuery.textScalerOf(context).scale(14) >
                                      18;
                              final create = FilledButton.icon(
                                  onPressed: _create,
                                  icon: const Icon(Icons.add, size: 20),
                                  label: const Text('Plan a ride'));
                              final join = OutlinedButton.icon(
                                  onPressed: _joinCode,
                                  icon:
                                      const Icon(Icons.key_outlined, size: 20),
                                  label: const Text('Join by code'));
                              return stacked
                                  ? Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.stretch,
                                      children: [
                                          create,
                                          const SizedBox(height: 10),
                                          join
                                        ])
                                  : Row(children: [
                                      Expanded(child: create),
                                      const SizedBox(width: 12),
                                      Expanded(child: join)
                                    ]);
                            }),
                            const SizedBox(height: 28),
                            TextField(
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
                                    hintText: 'Search rides and places',
                                    prefixIcon: Icon(Icons.search))),
                            const SizedBox(height: 14),
                            Wrap(spacing: 8, children: [
                              for (final entry in {
                                'all': 'Discover',
                                'mine': 'My rides',
                                'upcoming': 'Upcoming',
                                'history': 'Past rides'
                              }.entries)
                                ChoiceChip(
                                    label: Text(entry.value),
                                    selected: view == entry.key,
                                    onSelected: (_) => ref
                                        .read(rideViewProvider.notifier)
                                        .state = entry.key)
                            ]),
                            const SizedBox(height: 22),
                            Row(children: [
                              Expanded(
                                  child: Text(
                                      view == 'mine'
                                          ? 'Your rides'
                                          : 'The open road',
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleLarge)),
                              const SizedBox(width: 12),
                              Text('Page ${paging.page + 1}',
                                  style: Theme.of(context).textTheme.bodySmall)
                            ]),
                            const SizedBox(height: 16),
                            rides.when(
                                loading: () => const LoadingPanel(),
                                error: (e, _) => StatePanel(
                                    icon: Icons.wifi_off,
                                    title: 'Couldn’t load rides',
                                    message: friendlyError(e),
                                    onAction: _refresh),
                                data: (items) => items.isEmpty
                                    ? StatePanel(
                                        title: 'Room for a new adventure',
                                        message: _search.text.isEmpty
                                            ? 'No rides here yet. Plan one and invite your friends.'
                                            : 'Try another place or ride name.',
                                        actionLabel: 'Plan a ride',
                                        onAction: _create)
                                    : Column(children: [
                                        for (final ride in items)
                                          Padding(
                                              padding: const EdgeInsets.only(
                                                  bottom: 14),
                                              child: RideCard(
                                                  ride: ride,
                                                  onTap: () => Navigator.push(
                                                      context,
                                                      MaterialPageRoute(
                                                          builder: (_) =>
                                                              RideDetailsScreen(
                                                                  ride:
                                                                      ride)))))
                                      ])),
                            if (paging.page > 0 || paging.hasNext)
                              Row(
                                  mainAxisAlignment:
                                      MainAxisAlignment.spaceBetween,
                                  children: [
                                    OutlinedButton.icon(
                                        onPressed: rides.isLoading ||
                                                paging.page == 0
                                            ? null
                                            : () =>
                                                paging.setPage(paging.page - 1),
                                        icon: const Icon(Icons.arrow_back,
                                            size: 18),
                                        label: const Text('Previous')),
                                    OutlinedButton.icon(
                                        onPressed: rides.isLoading ||
                                                !paging.hasNext
                                            ? null
                                            : () =>
                                                paging.setPage(paging.page + 1),
                                        icon: const Icon(Icons.arrow_forward,
                                            size: 18),
                                        label: const Text('Next'))
                                  ]),
                          ])),
                ])));
  }
}

class _Metric extends StatelessWidget {
  final String value, label;
  const _Metric(this.value, this.label);
  @override
  Widget build(BuildContext context) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
      decoration: BoxDecoration(
          color: Colors.white,
          border: Border.all(color: AppTheme.border),
          borderRadius: BorderRadius.circular(16)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(value,
            style: const TextStyle(
                fontSize: 26, letterSpacing: -1, fontWeight: FontWeight.w700)),
        Text(label, style: const TextStyle(fontSize: 12, color: AppTheme.muted))
      ]));
}

class _JoinCodeDialog extends StatefulWidget {
  const _JoinCodeDialog();
  @override
  State<_JoinCodeDialog> createState() => _JoinCodeDialogState();
}

class _JoinCodeDialogState extends State<_JoinCodeDialog> {
  final _code = TextEditingController();
  bool _busy = false;
  String? _error;
  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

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
      final ride = await ApiService.joinByCode(_code.text);
      if (mounted) Navigator.pop(context, ride);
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
                enabled: !_busy,
                autofocus: true,
                textInputAction: TextInputAction.go,
                onSubmitted: (_) {
                  if (!_busy) _join();
                },
                textCapitalization: TextCapitalization.characters,
                decoration:
                    InputDecoration(labelText: 'Ride code', errorText: _error))
          ]),
          actions: [
            TextButton(
                onPressed: _busy ? null : () => Navigator.pop(context),
                child: const Text('Cancel')),
            FilledButton(
                onPressed: _busy ? null : _join,
                child: Text(_busy ? 'Joining…' : 'Join ride'))
          ]);
}
