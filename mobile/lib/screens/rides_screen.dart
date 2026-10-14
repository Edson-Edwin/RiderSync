import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../theme/app_theme.dart';
import '../providers/app_providers.dart';
import '../widgets/stat_card.dart';
import '../widgets/ride_card.dart';
import '../widgets/quick_actions_sheet.dart';
import 'ride_details_screen.dart';

class RidesScreen extends ConsumerStatefulWidget {
  const RidesScreen({super.key});

  @override
  ConsumerState<RidesScreen> createState() => _RidesScreenState();
}

class _RidesScreenState extends ConsumerState<RidesScreen>
    with SingleTickerProviderStateMixin {
  final TextEditingController _searchController = TextEditingController();
  late TabController _tabController;
  String _searchQuery = '';
  Timer? _searchDebounce;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
    _searchController.addListener(() {
      setState(() {
        _searchQuery = _searchController.text.trim().toLowerCase();
      });
      _searchDebounce?.cancel();
      _searchDebounce = Timer(const Duration(milliseconds: 250), () {
        ref.read(ridesProvider.notifier).setSearch(_searchQuery);
      });
    });
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _searchController.dispose();
    _tabController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ridesAsync = ref.watch(ridesProvider);
    final statsAsync = ref.watch(dashboardStatsProvider);

    return Scaffold(
      backgroundColor: AppTheme.bgDark,
      body: SafeArea(
        child: RefreshIndicator(
          color: AppTheme.primaryTeal,
          onRefresh: () async {
            ref.invalidate(dashboardStatsProvider);
            await ref.read(ridesProvider.notifier).refresh();
          },
          child: CustomScrollView(
            slivers: [
              // HEADER
              SliverPadding(
                padding: const EdgeInsets.all(16.0),
                sliver: SliverToBoxAdapter(
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Row(
                        children: [
                          CircleAvatar(
                            radius: 20,
                            backgroundColor: Colors.grey.shade800,
                            child:
                                const Icon(Icons.person, color: Colors.white),
                          ),
                          const SizedBox(width: 12),
                          const Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('Ride Management',
                                  style: TextStyle(
                                      color: Colors.white,
                                      fontSize: 20,
                                      fontWeight: FontWeight.bold)),
                              Text('Plan, organize, and follow your team.',
                                  style: TextStyle(
                                      color: Colors.grey, fontSize: 12)),
                            ],
                          ),
                        ],
                      ),
                      Row(
                        children: [
                          IconButton(
                            icon: const Icon(Icons.notifications_none,
                                color: Colors.white),
                            onPressed: () {},
                          ),
                          IconButton(
                            icon: const Icon(Icons.more_vert,
                                color: Colors.white),
                            onPressed: () => QuickActionsSheet.show(context),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),

              // STATS 2x2 GRID
              SliverPadding(
                padding: const EdgeInsets.symmetric(horizontal: 16.0),
                sliver: SliverToBoxAdapter(
                  child: statsAsync.when(
                    data: (stats) {
                      final durationStr =
                          '${stats.totalDurationSeconds ~/ 3600}h ${(stats.totalDurationSeconds % 3600) ~/ 60}m';
                      return Column(
                        children: [
                          Row(
                            children: [
                              Expanded(
                                  child: StatCard(
                                      title: 'TOTAL RIDES',
                                      value: '${stats.totalRides}')),
                              const SizedBox(width: 12),
                              Expanded(
                                  child: StatCard(
                                      title: 'UPCOMING RIDES',
                                      value: '${stats.upcomingRides}')),
                            ],
                          ),
                          const SizedBox(height: 12),
                          Row(
                            children: [
                              Expanded(
                                  child: StatCard(
                                      title: 'TOTAL DURATION',
                                      value: durationStr)),
                              const SizedBox(width: 12),
                              Expanded(
                                  child: StatCard(
                                      title: 'TOTAL DISTANCE',
                                      value:
                                          '${(stats.totalDistanceMeters / 1000).toStringAsFixed(0)} km')),
                            ],
                          ),
                        ],
                      );
                    },
                    loading: () => const Center(
                        child: CircularProgressIndicator(
                            color: AppTheme.primaryTeal)),
                    error: (err, stack) => const Text('Failed to load stats',
                        style: TextStyle(color: Colors.red)),
                  ),
                ),
              ),

              // HERO CARD
              SliverPadding(
                padding: const EdgeInsets.all(16.0),
                sliver: SliverToBoxAdapter(
                  child: Container(
                    height: 140,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(16),
                      image: const DecorationImage(
                        image: NetworkImage(
                            'https://images.unsplash.com/photo-1449426468159-d96dbf08f19f?auto=format&fit=crop&w=800&q=80'),
                        fit: BoxFit.cover,
                      ),
                    ),
                    child: Stack(
                      children: [
                        Container(
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(16),
                            gradient: LinearGradient(
                              begin: Alignment.centerLeft,
                              end: Alignment.centerRight,
                              colors: [
                                Colors.black.withOpacity(0.8),
                                Colors.transparent
                              ],
                            ),
                          ),
                        ),
                        Padding(
                          padding: const EdgeInsets.all(20.0),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              const Text('More roads.\nBetter stories.',
                                  style: TextStyle(
                                      color: Colors.white,
                                      fontSize: 22,
                                      fontWeight: FontWeight.bold,
                                      height: 1.2)),
                              const SizedBox(height: 12),
                              ElevatedButton(
                                onPressed: () {},
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: AppTheme.primaryTeal,
                                  foregroundColor: Colors.white,
                                  shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(20)),
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 20, vertical: 10),
                                  minimumSize: Size.zero,
                                ),
                                child: const Text('+ Plan Ride',
                                    style:
                                        TextStyle(fontWeight: FontWeight.bold)),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),

              // TABS & SEARCH
              SliverPersistentHeader(
                pinned: true,
                delegate: _SliverAppBarDelegate(
                  Container(
                    color: AppTheme.bgDark,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        TabBar(
                          controller: _tabController,
                          indicatorColor: AppTheme.primaryTeal,
                          labelColor: AppTheme.primaryTeal,
                          unselectedLabelColor: Colors.grey,
                          tabs: const [
                            Tab(text: 'Upcoming'),
                            Tab(text: 'My Rides'),
                            Tab(text: 'History'),
                          ],
                        ),
                        Padding(
                          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                          child: Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _searchController,
                                  style: const TextStyle(
                                      color: Colors.white, fontSize: 14),
                                  decoration: InputDecoration(
                                    hintText: 'Search rides...',
                                    hintStyle: TextStyle(
                                        color: Colors.grey.shade500,
                                        fontSize: 13),
                                    prefixIcon: const Icon(Icons.search,
                                        color: AppTheme.primaryTeal),
                                    suffixIcon:
                                        _searchController.text.isNotEmpty
                                            ? IconButton(
                                                icon: const Icon(Icons.clear,
                                                    color: Colors.grey),
                                                onPressed: () {
                                                  _searchController.clear();
                                                },
                                              )
                                            : null,
                                    filled: true,
                                    fillColor: AppTheme.cardDark,
                                    border: OutlineInputBorder(
                                        borderRadius: BorderRadius.circular(16),
                                        borderSide: BorderSide.none),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Container(
                                decoration: BoxDecoration(
                                  color: AppTheme.cardDark,
                                  borderRadius: BorderRadius.circular(16),
                                ),
                                child: IconButton(
                                  icon: const Icon(Icons.filter_list,
                                      color: AppTheme.primaryTeal),
                                  onPressed: () {},
                                ),
                              )
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  height: 120.0,
                ),
              ),

              // RIDE LIST
              ridesAsync.when(
                data: (rides) {
                  // Filter rides based on search query
                  var filtered = rides;
                  if (_searchQuery.isNotEmpty) {
                    filtered = rides
                        .where(
                            (r) => r.title.toLowerCase().contains(_searchQuery))
                        .toList();
                  }

                  if (filtered.isEmpty) {
                    return SliverFillRemaining(
                      hasScrollBody: false,
                      child: Center(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(Icons.two_wheeler,
                                size: 64, color: Colors.grey),
                            const SizedBox(height: 16),
                            const Text('No rides found',
                                style: TextStyle(
                                    color: Colors.white,
                                    fontSize: 18,
                                    fontWeight: FontWeight.bold)),
                            const SizedBox(height: 8),
                            const Text(
                                'Plan your next route and invite your crew.',
                                style: TextStyle(color: Colors.grey)),
                            const SizedBox(height: 16),
                            OutlinedButton(
                              onPressed: () {},
                              style: OutlinedButton.styleFrom(
                                  foregroundColor: AppTheme.primaryTeal),
                              child: const Text('Plan a Ride'),
                            )
                          ],
                        ),
                      ),
                    );
                  }

                  return SliverPadding(
                    padding: const EdgeInsets.all(16.0).copyWith(bottom: 100),
                    sliver: SliverList(
                      delegate: SliverChildBuilderDelegate(
                        (context, index) {
                          return RideCard(
                            ride: filtered[index],
                            onTap: () {
                              Navigator.push(
                                context,
                                MaterialPageRoute(
                                    builder: (_) => RideDetailsScreen(
                                        ride: filtered[index])),
                              );
                            },
                          );
                        },
                        childCount: filtered.length,
                      ),
                    ),
                  );
                },
                loading: () => const SliverFillRemaining(
                    child: Center(
                        child: CircularProgressIndicator(
                            color: AppTheme.primaryTeal))),
                error: (err, stack) => SliverFillRemaining(
                    child: Center(
                        child: Text('Error loading rides: $err',
                            style: const TextStyle(color: Colors.red)))),
              ),
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.only(bottom: 100),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      TextButton(
                        onPressed: ridesAsync.isLoading ||
                                ref.read(ridesProvider.notifier).page == 0
                            ? null
                            : () => ref.read(ridesProvider.notifier).setPage(
                                ref.read(ridesProvider.notifier).page - 1),
                        child: const Text('Previous'),
                      ),
                      Text('Page ${ref.read(ridesProvider.notifier).page + 1}',
                          style: const TextStyle(color: Colors.white)),
                      TextButton(
                        onPressed: ridesAsync.isLoading ||
                                !ref.read(ridesProvider.notifier).hasNext
                            ? null
                            : () => ref.read(ridesProvider.notifier).setPage(
                                ref.read(ridesProvider.notifier).page + 1),
                        child: const Text('Next'),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
      floatingActionButton: FloatingActionButton(
        onPressed: () => QuickActionsSheet.show(context),
        backgroundColor: AppTheme.primaryTeal,
        child: const Icon(Icons.add, color: Colors.white),
      ),
    );
  }
}

class _SliverAppBarDelegate extends SliverPersistentHeaderDelegate {
  final Widget child;
  final double height;

  _SliverAppBarDelegate(this.child, {required this.height});

  @override
  double get minExtent => height;
  @override
  double get maxExtent => height;

  @override
  Widget build(
      BuildContext context, double shrinkOffset, bool overlapsContent) {
    return child;
  }

  @override
  bool shouldRebuild(_SliverAppBarDelegate oldDelegate) {
    return oldDelegate.height != height || oldDelegate.child != child;
  }
}
