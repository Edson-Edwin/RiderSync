import 'dart:convert';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../models/ride_model.dart';
import '../models/user_model.dart';
import '../models/motorcycle_model.dart';
import '../services/api_service.dart';

// ==========================================
// User Profile Riverpod Provider with Offline Cache
// ==========================================
final userProfileProvider =
    AsyncNotifierProvider<UserProfileNotifier, UserModel?>(() {
  return UserProfileNotifier();
});

class UserProfileNotifier extends AsyncNotifier<UserModel?> {
  static const _cacheKey = 'cached_user_profile';

  @override
  Future<UserModel?> build() async {
    return _loadProfile();
  }

  Future<UserModel?> _loadProfile() async {
    // 1. Try loading from offline cache
    try {
      final prefs = await SharedPreferences.getInstance();
      final cachedJson = prefs.getString(_cacheKey);
      if (cachedJson != null) {
        state = AsyncData(UserModel.fromJson(json.decode(cachedJson)));
      }
    } catch (_) {}

    // 2. Fetch fresh data from API
    try {
      final profile = await ApiService.getProfile();
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_cacheKey, json.encode(profile.toJson()));
      return profile;
    } catch (e) {
      if (state.hasValue && state.value != null) {
        return state.value;
      }
      rethrow;
    }
  }

  Future<void> refresh() async {
    state = const AsyncLoading();
    state = await AsyncValue.guard(() => _loadProfile());
  }
}

// ==========================================
// Rides List Riverpod Provider with Offline Cache
// ==========================================
final ridesProvider = AsyncNotifierProvider<RidesNotifier, List<RideModel>>(() {
  return RidesNotifier();
});

class DashboardStats {
  final int totalRides;
  final int upcomingRides;
  final int totalDurationSeconds;
  final double totalDistanceMeters;

  DashboardStats({
    required this.totalRides,
    required this.upcomingRides,
    required this.totalDurationSeconds,
    required this.totalDistanceMeters,
  });
}

final dashboardStatsProvider = FutureProvider<DashboardStats>((ref) async {
  final data = await ApiService.rideStats();
  return DashboardStats(
    totalRides: (data['total'] as num).toInt(),
    upcomingRides: (data['upcoming'] as num).toInt(),
    totalDurationSeconds: ((data['total_duration_min'] as num) * 60).round(),
    totalDistanceMeters: (data['total_distance_km'] as num).toDouble() * 1000,
  );
});

final ridePageLoaderProvider =
    Provider<Future<List<RideModel>> Function(int, int, String)>((ref) {
  return (page, limit, search) =>
      ApiService.listRides(page: page, limit: limit, search: search);
});

class RidesNotifier extends AsyncNotifier<List<RideModel>> {
  static const pageSize = 24;
  int page = 0;
  String search = '';
  bool hasNext = false;
  static const _cacheKey = 'cached_rides_page';
  int _requestVersion = 0;

  @override
  Future<List<RideModel>> build() async {
    return fetchRides();
  }

  Future<List<RideModel>> fetchRides() async {
    final requestedPage = page;
    final requestedSearch = search;
    final loadPage = ref.read(ridePageLoaderProvider);
    // 1. Try loading offline cache first
    try {
      final prefs = await SharedPreferences.getInstance();
      final cachedString = prefs.getString(_cacheKey);
      if (cachedString != null &&
          requestedPage == 0 &&
          requestedSearch.isEmpty &&
          page == requestedPage &&
          search == requestedSearch) {
        final List list = json.decode(cachedString);
        final cachedRides =
            list.take(pageSize).map((j) => RideModel.fromJson(j)).toList();
        hasNext = cachedRides.length == pageSize;
        state = AsyncData(cachedRides);
      }
    } catch (_) {}

    // 2. Fetch fresh rides list from server
    try {
      final rides = await loadPage(requestedPage, pageSize, requestedSearch);
      if (page == requestedPage && search == requestedSearch) {
        hasNext = rides.length == pageSize;
      }
      final prefs = await SharedPreferences.getInstance();
      if (requestedPage == 0 && requestedSearch.isEmpty) {
        await prefs.setString(
            _cacheKey, json.encode(rides.map((r) => r.toJson()).toList()));
      }
      return rides;
    } catch (e) {
      if (state.hasValue && state.value != null) {
        return state.value!;
      }
      rethrow;
    }
  }

  Future<void> setPage(int nextPage) async {
    if (nextPage < 0 || state.isLoading) return;
    page = nextPage;
    await refresh();
  }

  Future<void> setSearch(String value) async {
    if (search == value) return;
    search = value;
    page = 0;
    await refresh();
  }

  Future<void> refresh() async {
    final requestVersion = ++_requestVersion;
    state = const AsyncLoading();
    final result = await AsyncValue.guard(() => fetchRides());
    if (requestVersion == _requestVersion) state = result;
  }
}

// ==========================================
// Garage / Motorcycles Riverpod Provider
// ==========================================
final garageProvider =
    AsyncNotifierProvider<GarageNotifier, List<MotorcycleModel>>(() {
  return GarageNotifier();
});

class GarageNotifier extends AsyncNotifier<List<MotorcycleModel>> {
  static const _cacheKey = 'cached_garage_list';

  @override
  Future<List<MotorcycleModel>> build() async {
    return fetchMotorcycles();
  }

  Future<List<MotorcycleModel>> fetchMotorcycles() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final cachedString = prefs.getString(_cacheKey);
      if (cachedString != null) {
        final List list = json.decode(cachedString);
        state =
            AsyncData(list.map((j) => MotorcycleModel.fromJson(j)).toList());
      }
    } catch (_) {}

    try {
      final items = await ApiService.listMotorcycles();
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
          _cacheKey, json.encode(items.map((m) => m.toJson()).toList()));
      return items;
    } catch (e) {
      if (state.hasValue && state.value != null) {
        return state.value!;
      }
      rethrow;
    }
  }

  Future<void> refresh() async {
    state = const AsyncLoading();
    state = await AsyncValue.guard(() => fetchMotorcycles());
  }
}
