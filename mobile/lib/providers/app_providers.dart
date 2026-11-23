import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../models/ride_model.dart';
import '../models/user_model.dart';
import '../models/motorcycle_model.dart';
import '../services/api_service.dart';

final userProfileProvider =
    AsyncNotifierProvider<UserProfileNotifier, UserModel?>(
        UserProfileNotifier.new);

class UserProfileNotifier extends AsyncNotifier<UserModel?> {
  @override
  Future<UserModel?> build() => ApiService.getProfile();
  Future<void> refresh() async {
    state = const AsyncLoading();
    state = await AsyncValue.guard(ApiService.getProfile);
  }
}

class DashboardStats {
  final int totalRides, upcomingRides, activeRides, overdueRides;
  final int totalDurationSeconds;
  final double totalDistanceMeters;
  DashboardStats(
      {required this.totalRides,
      required this.upcomingRides,
      required this.activeRides,
      required this.overdueRides,
      required this.totalDurationSeconds,
      required this.totalDistanceMeters});
}

final dashboardStatsProvider = FutureProvider<DashboardStats>((ref) async {
  final d = await ApiService.rideStats();
  return DashboardStats(
      totalRides: (d['total'] as num? ?? 0).toInt(),
      upcomingRides: (d['upcoming'] as num? ?? 0).toInt(),
      activeRides: (d['active'] as num? ?? 0).toInt(),
      overdueRides: (d['overdue'] as num? ?? 0).toInt(),
      totalDurationSeconds:
          ((d['total_duration_min'] as num? ?? 0) * 60).round(),
      totalDistanceMeters:
          (d['total_distance_km'] as num? ?? 0).toDouble() * 1000);
});
final rideViewProvider = StateProvider<String>((ref) => 'upcoming');
final ridePageLoaderProvider =
    Provider<Future<List<RideModel>> Function(int, int, String)>((ref) {
  final view = ref.watch(rideViewProvider);
  return (page, limit, search) => ApiService.listRides(
      page: page, limit: limit, search: search, view: view);
});
final ridesProvider =
    AsyncNotifierProvider<RidesNotifier, List<RideModel>>(RidesNotifier.new);

class RidesNotifier extends AsyncNotifier<List<RideModel>> {
  static const pageSize = 24;
  int page = 0;
  String search = '';
  bool hasNext = false;
  int _requestVersion = 0;
  @override
  Future<List<RideModel>> build() async {
    final loader = ref.watch(ridePageLoaderProvider);
    page = 0;
    final version = ++_requestVersion;
    final result = await loader(page, pageSize, search);
    if (version == _requestVersion) hasNext = result.length == pageSize;
    return result;
  }

  Future<void> setPage(int next) async {
    if (next < 0 || state.isLoading) return;
    page = next;
    await refresh();
  }

  Future<void> setSearch(String value) async {
    if (search == value) return;
    search = value;
    page = 0;
    await refresh();
  }

  Future<void> refresh() async {
    final version = ++_requestVersion;
    state = const AsyncLoading();
    final result = await AsyncValue.guard(
        () => ref.read(ridePageLoaderProvider)(page, pageSize, search));
    if (version != _requestVersion) return;
    hasNext = (result.valueOrNull?.length ?? 0) == pageSize;
    state = result;
  }
}

final garageProvider =
    AsyncNotifierProvider<GarageNotifier, List<MotorcycleModel>>(
        GarageNotifier.new);

class GarageNotifier extends AsyncNotifier<List<MotorcycleModel>> {
  @override
  Future<List<MotorcycleModel>> build() => ApiService.listMotorcycles();
  Future<void> refresh() async {
    state = const AsyncLoading();
    state = await AsyncValue.guard(ApiService.listMotorcycles);
  }
}
