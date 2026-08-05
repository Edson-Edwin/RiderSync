import 'dart:convert';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../models/ride_model.dart';
import '../models/user_model.dart';
import '../models/motorcycle_model.dart';
import '../models/emergency_contact_model.dart';
import '../services/api_service.dart';

// ==========================================
// User Profile Riverpod Provider with Offline Cache
// ==========================================
final userProfileProvider = AsyncNotifierProvider<UserProfileNotifier, UserModel?>(() {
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

class RidesNotifier extends AsyncNotifier<List<RideModel>> {
  static const _cacheKey = 'cached_rides_list';

  @override
  Future<List<RideModel>> build() async {
    return fetchRides();
  }

  Future<List<RideModel>> fetchRides() async {
    // 1. Try loading offline cache first
    try {
      final prefs = await SharedPreferences.getInstance();
      final cachedString = prefs.getString(_cacheKey);
      if (cachedString != null) {
        final List list = json.decode(cachedString);
        state = AsyncData(list.map((j) => RideModel.fromJson(j)).toList());
      }
    } catch (_) {}

    // 2. Fetch fresh rides list from server
    try {
      final rides = await ApiService.listRides();
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_cacheKey, json.encode(rides.map((r) => r.toJson()).toList()));
      return rides;
    } catch (e) {
      if (state.hasValue && state.value != null) {
        return state.value!;
      }
      rethrow;
    }
  }

  Future<void> refresh() async {
    state = const AsyncLoading();
    state = await AsyncValue.guard(() => fetchRides());
  }
}


// ==========================================
// Garage / Motorcycles Riverpod Provider
// ==========================================
final garageProvider = AsyncNotifierProvider<GarageNotifier, List<MotorcycleModel>>(() {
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
        state = AsyncData(list.map((j) => MotorcycleModel.fromJson(j)).toList());
      }
    } catch (_) {}

    try {
      final items = await ApiService.listMotorcycles();
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_cacheKey, json.encode(items.map((m) => m.toJson()).toList()));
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
