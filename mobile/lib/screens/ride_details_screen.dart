import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../models/ride_model.dart';
import '../services/api_service.dart';
import '../core/network/api_client.dart';
import '../core/errors/exceptions.dart';
import '../providers/app_providers.dart';
import '../services/live_tracking_controller.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import '../widgets/ride_briefing_fields.dart';
import 'ride_details_tabs/details_tab.dart';
import 'ride_details_tabs/route_tab.dart';
import 'ride_details_tabs/riders_tab.dart';
import 'ride_details_tabs/discussion_tab.dart';
import 'live_tracking_screen.dart';
import 'family_sharing_screen.dart';
import 'create_ride_screen.dart';
import 'ride_recap_screen.dart';
import 'saved_event_trips_screen.dart';
import 'ride_updates_screen.dart';

class RideDetailsScreen extends ConsumerStatefulWidget {
  final RideModel ride;
  final String? admissionStatus;
  const RideDetailsScreen(
      {super.key, required this.ride, this.admissionStatus});
  @override
  ConsumerState<RideDetailsScreen> createState() => _RideDetailsScreenState();
}

class _RideDetailsScreenState extends ConsumerState<RideDetailsScreen>
    with WidgetsBindingObserver {
  late RideModel _ride = widget.ride;
  late Map<String, dynamic>? _membership = widget.admissionStatus == null
      ? null
      : {'member': false, 'status': widget.admissionStatus};
  String? _error;
  bool _busy = false;
  bool _hasDetailAccess = false;
  int _refreshVersion = 0;
  int _crewVersion = 0;
  Timer? _rolePoll;
  bool _refreshing = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
    _rolePoll = Timer.periodic(const Duration(seconds: 20), (_) {
      if (!_busy &&
          !_refreshing &&
          (_isMember || _awaitingAdmission) &&
          WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed &&
          ModalRoute.of(context)?.isCurrent == true) {
        _refresh();
      }
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !_busy) _refresh();
  }

  @override
  void dispose() {
    _rolePoll?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  Future<void> _refresh() async {
    final version = ++_refreshVersion;
    _refreshing = true;
    Map<String, dynamic>? membership;
    try {
      // Membership can change even when a private ride is no longer readable.
      membership = await ApiService.membership(_ride.id);
      if (!mounted || version != _refreshVersion) return;
      setState(() {
        _membership = membership;
        if (_ride.isPrivate != false && !_isMember) _hasDetailAccess = false;
      });
      final ride = await ApiService.getRide(_ride.id);
      if (mounted && version == _refreshVersion) {
        setState(() {
          _ride = ride;
          _membership = membership;
          _hasDetailAccess = true;
          _crewVersion++;
          _error = null;
        });
      }
    } catch (e) {
      if (mounted && version == _refreshVersion) {
        setState(() {
          _error = friendlyError(e);
          _crewVersion++;
          if (e is UnauthorizedException ||
              (e is ServerException && {403, 404}.contains(e.statusCode))) {
            _hasDetailAccess = false;
            _membership = membership;
          }
        });
      }
    } finally {
      if (version == _refreshVersion) _refreshing = false;
    }
  }

  Future<void> _action(String action) async {
    if (_busy) return;
    ++_refreshVersion;
    setState(() => _busy = true);
    try {
      dynamic response;
      if (action == 'accept') {
        response = await ApiClient.post(
            '/rides/${_ride.id}/participants/${_membership!['user_id']}/accept');
      } else {
        response = await ApiClient.post(
            '/rides/${_ride.id}/${action == 'cancel-request' ? 'leave' : action}');
      }
      if (!mounted) return;
      if ((action == 'join' || action == 'accept') &&
          response is Map &&
          ['REQUESTED', 'WAITLISTED'].contains(response['status'])) {
        setState(() => _membership = {
              ...?_membership,
              'member': false,
              'status': response['status']
            });
      }
      if (action == 'cancel-request') {
        setState(() => _membership = {'member': false});
        showMessage(context, 'Your place request was cancelled.');
      }
      if (action == 'end' || action == 'leave') {
        final tracking = ref.read(liveTrackingProvider);
        if (tracking.displayedRide?.id == _ride.id) {
          if (action == 'leave') {
            tracking.revokeAccess();
          } else {
            await tracking.stop();
          }
        }
      }
      if (!mounted) return;
      ref.invalidate(ridesProvider);
      ref.invalidate(dashboardStatsProvider);
      if (action == 'leave') {
        setState(() => _membership = {'member': false});
        Navigator.pop(context);
        return;
      }
      await _refresh();
    } catch (e) {
      if (mounted) {
        showMessage(context, e);
        await _refresh();
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _confirm(String action) async {
    final yes = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: Text(action == 'cancel-request'
                    ? 'Cancel your place request?'
                    : action == 'end'
                        ? 'Finish this ride?'
                        : 'Leave this ride?'),
                content: Text(action == 'cancel-request'
                    ? 'Your approval request or waitlist position will be released.'
                    : action == 'end'
                        ? 'This marks the ride as completed for everyone.'
                        : 'You will no longer have access to ride chat or live locations.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx, false),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      child: const Text('Confirm'))
                ]));
    if (yes == true && mounted) await _action(action);
  }

  bool get _awaitingAdmission =>
      ['REQUESTED', 'WAITLISTED'].contains(_membership?['status']);

  String get _admissionStatus {
    if (_membership?['status'] == 'REQUESTED') {
      return 'Your request is awaiting organizer approval.';
    }
    final position = _membership?['queue_position'];
    return position == null
        ? 'You are on the waitlist.'
        : 'You are number $position on the waitlist.';
  }

  Future<void> _editBriefing() async {
    var viewed = _ride;
    final saved = await Navigator.push<Map<String, dynamic>>(
        context,
        MaterialPageRoute(
            builder: (_) => BriefingEditor(
                original: viewed.briefing,
                departure: viewed.date ?? DateTime.now(),
                reload: () async {
                  viewed = await ApiService.getRide(viewed.id);
                  return (
                    briefing: viewed.briefing,
                    departure: viewed.date ?? DateTime.now()
                  );
                },
                onSave: (draft) async {
                  final patch = <String, dynamic>{
                    for (final k in {...draft.keys, ...viewed.briefing.keys})
                      if (draft[k] != viewed.briefing[k]) k: draft[k]
                  };
                  if (patch.isEmpty) return;
                  await ApiClient.patch('/rides/${viewed.id}/briefing', body: {
                    'expected_updated_at': viewed.updatedAt,
                    'briefing': patch
                  });
                })));
    if (!mounted) return;
    if (saved != null) ref.invalidate(ridesProvider);
    await _refresh();
  }

  bool get _isMember =>
      _membership?['member'] == true &&
      (_membership?['status'] == null || _membership?['status'] == 'ACCEPTED');

  @override
  Widget build(BuildContext context) {
    final keyboardOpen = MediaQuery.viewInsetsOf(context).bottom > 0;
    final member = _isMember;
    final owner =
        member && _error == null && _membership?['user_id'] == _ride.creatorId;
    final operator = member &&
        _error == null &&
        (owner || _membership?['role'] == 'CO_LEADER');
    final invited = _membership?['status'] == 'INVITED' ||
        _membership?['status'] == 'PENDING';
    // A list or cached model is only a preview. Show the route once the
    // detail endpoint has confirmed access for the current rider.
    if (!_hasDetailAccess) {
      return Scaffold(
          appBar: AppBar(title: const Text('Ride details')),
          body: _error == null
              ? const LoadingPanel()
              : ListView(children: [
                  StatePanel(
                    icon: Icons.lock_outline,
                    title: _awaitingAdmission
                        ? 'Ride admission'
                        : 'Ride details unavailable',
                    message: _awaitingAdmission ? _admissionStatus : _error!,
                    actionLabel: _awaitingAdmission
                        ? 'Refresh status'
                        : invited
                            ? 'Accept invitation'
                            : 'Try again',
                    onAction: _busy
                        ? null
                        : invited
                            ? () => _action('accept')
                            : _refresh,
                  ),
                  if (_awaitingAdmission)
                    TextButton(
                        onPressed:
                            _busy ? null : () => _confirm('cancel-request'),
                        child: const Text('Cancel place request')),
                ]));
    }
    final planned = ['PLANNED', 'PUBLISHED'].contains(_ride.status);
    final overdue = _ride.scheduleState == RideScheduleState.overdue;
    return DefaultTabController(
        length: 4,
        child: Scaffold(
            appBar: AppBar(title: const Text('Ride details'), actions: [
              IconButton(
                  tooltip: 'Refresh ride',
                  onPressed: _busy ? null : _refresh,
                  icon: const Icon(Icons.refresh)),
              if (owner && _ride.status != 'COMPLETED')
                IconButton(
                    tooltip: 'Duplicate as private draft',
                    icon: const Icon(Icons.copy_outlined),
                    onPressed: _busy
                        ? null
                        : () async {
                            final use = await showDialog<bool>(
                                context: context,
                                builder: (ctx) => AlertDialog(
                                        title: const Text(
                                            'Reuse this route as a private draft?'),
                                        content: Text(
                                            'Copy “${_ride.title}” and its ordered places. Review stop names for private addresses. Dates, descriptions, free-text stop notes, gear, photos, codes, contacts and invitations are cleared.'),
                                        actions: [
                                          TextButton(
                                              onPressed: () =>
                                                  Navigator.pop(ctx, false),
                                              child: const Text('Cancel')),
                                          FilledButton(
                                              onPressed: () =>
                                                  Navigator.pop(ctx, true),
                                              child: const Text(
                                                  'Review private draft'))
                                        ]));
                            if (use == true && mounted)
                              Navigator.push(
                                  context,
                                  MaterialPageRoute(
                                      builder: (_) =>
                                          CreateRideScreen(template: _ride)));
                          }),
              if (owner)
                PopupMenuButton<String>(
                    tooltip: 'Manage event listings',
                    enabled: !_busy,
                    onSelected: (_) => Navigator.push(
                        context,
                        MaterialPageRoute(
                            builder: (_) =>
                                RideEventListingsScreen(rideId: _ride.id))),
                    itemBuilder: (_) => const [
                          PopupMenuItem(
                              value: 'listings',
                              child: Text('Manage event listings'))
                        ]),
              if (member && _error == null && !owner)
                PopupMenuButton<String>(
                    onSelected: (action) {
                      if (!_busy) _confirm(action);
                    },
                    itemBuilder: (_) => [
                          const PopupMenuItem(
                              value: 'leave', child: Text('Leave ride'))
                        ])
            ]),
            body: NestedScrollView(
                headerSliverBuilder: (context, innerScrolled) => [
                      if (!keyboardOpen)
                        SliverToBoxAdapter(
                            child: Padding(
                                padding:
                                    const EdgeInsets.fromLTRB(24, 8, 24, 18),
                                child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Wrap(spacing: 8, children: [
                                        StatusPill(rideStatusLabel(_ride),
                                            active: _ride.status == 'ACTIVE'),
                                        StatusPill(switch (_ride.isPrivate) {
                                          true => 'Private ride',
                                          false => 'Open ride',
                                          null => 'Visibility unavailable',
                                        })
                                      ]),
                                      const SizedBox(height: 12),
                                      Text(_ride.title,
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: Theme.of(context)
                                              .textTheme
                                              .headlineMedium),
                                      const SizedBox(height: 8),
                                      Text(rideDepartureLabel(_ride),
                                          style: const TextStyle(
                                              color: AppTheme.muted)),
                                      if (overdue)
                                        Text(owner
                                            ? 'The scheduled departure has passed. Start the ride when ready, or use Ride plan updates to reschedule or cancel.'
                                            : operator
                                                ? 'The scheduled departure has passed. Start the ride when ready, or ask the owner to reschedule.'
                                                : 'The scheduled departure has passed. Check the plan with the organizer.'),
                                      if (member)
                                        RideUpdatesEntry(
                                            rideId: _ride.id,
                                            refresh: _crewVersion,
                                            onChanged: () {
                                              ref.invalidate(ridesProvider);
                                              ref.invalidate(
                                                  dashboardStatsProvider);
                                              _refresh();
                                            }),
                                      if (_ride.isPrivate == true &&
                                          _ride.secretCode != null &&
                                          member)
                                        TextButton.icon(
                                            onPressed: () {
                                              Clipboard.setData(ClipboardData(
                                                  text: _ride.secretCode!));
                                              showMessage(
                                                  context, 'Ride code copied');
                                            },
                                            icon: const Icon(Icons.copy,
                                                size: 16),
                                            label: Text(
                                                'Code: ${_ride.secretCode}'))
                                    ]))),
                      if (_error != null)
                        SliverToBoxAdapter(
                            child: Padding(
                                padding:
                                    const EdgeInsets.symmetric(horizontal: 24),
                                child: Text(_error!,
                                    style: const TextStyle(
                                        color: AppTheme.accentCrimson)))),
                      SliverPersistentHeader(
                          pinned: true,
                          delegate: _RideTabs(
                              Theme.of(context).scaffoldBackgroundColor,
                              const TabBar(
                                  isScrollable: true,
                                  tabAlignment: TabAlignment.start,
                                  tabs: [
                                    Tab(text: 'Overview'),
                                    Tab(text: 'Route'),
                                    Tab(text: 'Riders'),
                                    Tab(text: 'Chat')
                                  ]))),
                    ],
                body: TabBarView(children: [
                  DetailsTab(
                      showDepartureBoard: operator ||
                          (member && _membership?['role'] == 'SWEEP'),
                      ride: _ride,
                      memberId:
                          member ? _membership!['user_id'] as String? : null,
                      onEditBriefing:
                          owner && planned && _ride.updatedAt != null && !_busy
                              ? _editBriefing
                              : null),
                  RouteTab(
                      ride: _ride,
                      onOptimize: operator &&
                              (planned || _ride.status == 'ACTIVE') &&
                              _ride.waypoints.length > 2 &&
                              !_busy
                          ? () => _action('optimize')
                          : null),
                  RidersTab(
                      ride: _ride,
                      isMember: member,
                      isOwner: owner,
                      canOperate: operator,
                      userId: _membership?['user_id'],
                      refreshVersion: _crewVersion,
                      onChanged: _refresh),
                  member
                      ? DiscussionTab(
                          ride: _ride,
                          canPin: operator,
                          onPermissionChanged: _refresh)
                      : const StatePanel(
                          icon: Icons.lock_outline,
                          title: 'A space for your group',
                          message: 'Join this ride to read and send messages.')
                ])),
            bottomNavigationBar: keyboardOpen
                ? null
                : SafeArea(
                    top: false,
                    child: Padding(
                        padding: const EdgeInsets.fromLTRB(24, 12, 24, 16),
                        child: Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              if (member && _ride.status == 'ACTIVE')
                                OutlinedButton.icon(
                                    onPressed: _busy
                                        ? null
                                        : () => Navigator.push(
                                            context,
                                            MaterialPageRoute(
                                                builder: (_) =>
                                                    FamilySharingScreen(
                                                        rideId: _ride.id))),
                                    icon: const Icon(Icons.family_restroom),
                                    label:
                                        const Text('Family location sharing')),
                              if (_membership == null)
                                OutlinedButton(
                                    onPressed: _busy ? null : _refresh,
                                    child: const Text('Reload membership'))
                              else if (member &&
                                  (planned || _ride.status == 'ACTIVE'))
                                FilledButton.icon(
                                    onPressed: _busy
                                        ? null
                                        : () =>
                                            openReviewedLiveMap(context, _ride),
                                    icon: const Icon(Icons.sensors),
                                    label: const Text('Live ride map'))
                              else if (member && _ride.status == 'COMPLETED')
                                FilledButton.icon(
                                    icon:
                                        const Icon(Icons.photo_album_outlined),
                                    label:
                                        const Text('Ride recap and arrivals'),
                                    onPressed: _busy
                                        ? null
                                        : () => Navigator.push(
                                            context,
                                            MaterialPageRoute(
                                                builder: (_) => RideRecapScreen(
                                                    rideId: _ride.id,
                                                    userId:
                                                        _membership!['user_id']
                                                            as String))))
                              else if (_awaitingAdmission) ...[
                                Text(_admissionStatus,
                                    textAlign: TextAlign.center),
                                TextButton(
                                    onPressed: _busy
                                        ? null
                                        : () => _confirm('cancel-request'),
                                    child: const Text('Cancel place request')),
                              ] else if (!member &&
                                  planned &&
                                  (invited || _ride.isPrivate == false))
                                FilledButton(
                                    onPressed: _busy
                                        ? null
                                        : () => _action(
                                            invited ? 'accept' : 'join'),
                                    child: Text(_busy
                                        ? 'Joining…'
                                        : invited
                                            ? 'Accept invitation'
                                            : _ride.briefing[
                                                        'approval_policy'] ==
                                                    'APPROVAL_REQUIRED'
                                                ? 'Request to join'
                                                : _ride.briefing[
                                                                'participant_cap'] !=
                                                            null &&
                                                        _ride.riderCount >=
                                                            _ride.briefing[
                                                                'participant_cap']
                                                    ? 'Join waitlist'
                                                    : 'Join this ride'))
                              else
                                Text(
                                    _ride.status == 'CANCELLED'
                                        ? 'This ride was cancelled.'
                                        : _ride.status == 'COMPLETED'
                                            ? 'This ride is complete.'
                                            : 'Ask the organizer for an invitation code.',
                                    textAlign: TextAlign.center),
                              if (operator && planned)
                                TextButton(
                                    onPressed: _busy
                                        ? null
                                        : () async {
                                            if (await reviewBeforeRideNavigation(
                                                    context, _ride.id,
                                                    action: 'Start ride') &&
                                                mounted) await _action('start');
                                          },
                                    child: const Text('Start ride')),
                              if (operator && _ride.status == 'ACTIVE')
                                TextButton(
                                    onPressed:
                                        _busy ? null : () => _confirm('end'),
                                    child: const Text('Finish ride')),
                            ])))));
  }
}

class _RideTabs extends SliverPersistentHeaderDelegate {
  final Color color;
  final TabBar tabs;
  _RideTabs(this.color, this.tabs);
  @override
  double get minExtent => tabs.preferredSize.height;
  @override
  double get maxExtent => minExtent;
  @override
  Widget build(
          BuildContext context, double shrinkOffset, bool overlapsContent) =>
      Material(color: color, child: tabs);
  @override
  bool shouldRebuild(covariant _RideTabs oldDelegate) =>
      oldDelegate.color != color || oldDelegate.tabs != tabs;
}
