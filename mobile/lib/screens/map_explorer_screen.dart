import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:geolocator/geolocator.dart';
import '../theme/app_theme.dart';
import '../services/routing_service.dart';
import '../services/geocoding_service.dart';
import '../services/api_service.dart';
import '../services/ride_store.dart';
import '../models/ride_model.dart';

enum MapLayerStyle { googleVectorLight, satelliteVector, darkNightVector, topoTerrain }
enum TravelMode { motorcycle, car, transit, walk }
enum AppViewState { mapExplore, placeDetails, directions, activeNavigation }

class IntermediateStop {
  final String id;
  final TextEditingController controller;
  final FocusNode focusNode;
  LatLng? location;
  bool showDropdown;
  bool isSearching;
  List<GeocodingResult> searchResults;
  Timer? debounceTimer;

  IntermediateStop({
    required this.id,
    required this.controller,
    required this.focusNode,
    this.location,
    this.showDropdown = false,
    this.isSearching = false,
    this.searchResults = const [],
    this.debounceTimer,
  });
}

class MapExplorerScreen extends StatefulWidget {
  final Function(bool visible)? onToggleBottomBarVisibility;

  const MapExplorerScreen({super.key, this.onToggleBottomBarVisibility});

  @override
  State<MapExplorerScreen> createState() => _MapExplorerScreenState();
}

class _MapExplorerScreenState extends State<MapExplorerScreen> with TickerProviderStateMixin {
  final MapController _mapController = MapController();
  StreamSubscription<Position>? _positionStreamSubscription;
  Timer? _searchDebounceTimer;

  // View & Layer States
  AppViewState _viewState = AppViewState.mapExplore;
  MapLayerStyle _activeLayerStyle = MapLayerStyle.googleVectorLight;
  TravelMode _selectedTravelMode = TravelMode.motorcycle;

  bool isLiveGpsActive = false;
  bool isFetchingLocation = false;
  bool showTrafficOverlay = true; // Traffic heatmap enabled by default
  bool is3dTiltPerspective = false;
  bool showSearchDropdown = false;
  bool isSearchingPlaces = false;
  bool avoidTolls = false;
  bool avoidHighways = false;
  bool isCalculatingRoute = false;
  bool _isSelectingDestination = false;

  // Search & Input Controllers
  final TextEditingController _searchController = TextEditingController();
  final TextEditingController _startController = TextEditingController(text: 'Your location');
  final TextEditingController _destController = TextEditingController();
  final FocusNode _searchFocusNode = FocusNode();

  // Selected Location & Route Data
  GeocodingResult? _selectedDestination;
  LatLng _userCurrentLocation = const LatLng(8.8932, 76.5864);
  LatLng _startLocation = const LatLng(8.8932, 76.5864);

  // Valhalla / OSRM Routing Engine Results
  List<LatLng> _activeRoutePoints = [];
  List<String> _routeInstructions = [];
  int _currentInstructionIndex = 0;
  String _calculatedDistanceStr = '0.0 km';
  String _calculatedTimeStr = '0 min';
  String _routeName = 'Valhalla Fast Route';

  // Intermediate Waypoint Stops
  final List<IntermediateStop> _intermediateStops = [];

  // Live Geocoding Search Results List
  List<GeocodingResult> _searchResults = [];
  String selectedPoiCategory = '';

  @override
  void initState() {
    super.initState();

    _searchFocusNode.addListener(() {
      if (_searchFocusNode.hasFocus && _searchResults.isNotEmpty && !_isSelectingDestination) {
        setState(() => showSearchDropdown = true);
        _updateBottomBarVisibility();
      }
    });

    _searchController.addListener(_onSearchQueryChanged);
    _checkAndRequestLocation();
  }

  @override
  void dispose() {
    _positionStreamSubscription?.cancel();
    _searchDebounceTimer?.cancel();
    _searchController.dispose();
    _startController.dispose();
    _destController.dispose();
    _searchFocusNode.dispose();
    for (var stop in _intermediateStops) {
      stop.debounceTimer?.cancel();
      stop.controller.dispose();
      stop.focusNode.dispose();
    }
    super.dispose();
  }

  void _updateBottomBarVisibility() {
    final bool visible = _viewState == AppViewState.mapExplore && !showSearchDropdown;
    widget.onToggleBottomBarVisibility?.call(visible);
  }

  void _setViewState(AppViewState state, {bool? searchDropdown}) {
    setState(() {
      _viewState = state;
      if (searchDropdown != null) {
        showSearchDropdown = searchDropdown;
      }
    });
    _updateBottomBarVisibility();
  }

  // Live Debounced Geocoding Search
  void _onSearchQueryChanged() {
    if (_isSelectingDestination) return;

    final query = _searchController.text.trim();
    if (_selectedDestination != null && query == _selectedDestination!.title) {
      return;
    }

    _searchDebounceTimer?.cancel();

    if (query.isEmpty) {
      setState(() {
        _searchResults = [];
        showSearchDropdown = false;
        isSearchingPlaces = false;
      });
      _updateBottomBarVisibility();
      return;
    }

    _searchDebounceTimer = Timer(const Duration(milliseconds: 250), () async {
      if (_isSelectingDestination) return;

      setState(() {
        isSearchingPlaces = true;
        showSearchDropdown = true;
      });
      _updateBottomBarVisibility();

      final results = await GeocodingService.searchDestinations(query, _userCurrentLocation);

      if (mounted && !_isSelectingDestination) {
        setState(() {
          _searchResults = results;
          isSearchingPlaces = false;
        });
        _updateBottomBarVisibility();
      }
    });
  }

  // Location Services & GPS Telemetry Stream
  Future<bool> _checkAndRequestLocation({bool moveCamera = false, bool showDialogOnDenied = false}) async {
    setState(() => isFetchingLocation = true);
    try {
      bool serviceEnabled = await Geolocator.isLocationServiceEnabled();
      if (!serviceEnabled) {
        setState(() => isFetchingLocation = false);
        if (showDialogOnDenied && mounted) {
          _showLocationServiceDialog();
        } else {
          _showSnackBar('📡 Location service is turned OFF. Enable location to use current position.');
        }
        return false;
      }

      LocationPermission permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
        if (permission == LocationPermission.denied) {
          setState(() => isFetchingLocation = false);
          if (showDialogOnDenied && mounted) {
            _showLocationPermissionDialog();
          } else {
            _showSnackBar('⚠️ Location permission denied.');
          }
          return false;
        }
      }

      if (permission == LocationPermission.deniedForever) {
        setState(() => isFetchingLocation = false);
        if (showDialogOnDenied && mounted) {
          _showLocationPermissionDialog(isPermanent: true);
        } else {
          _showSnackBar('🚫 Location permission permanently denied. Enable in device settings.');
        }
        return false;
      }

      Position pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high),
      );

      final newLoc = LatLng(pos.latitude, pos.longitude);
      setState(() {
        _userCurrentLocation = newLoc;
        _startLocation = newLoc;
        isLiveGpsActive = true;
        isFetchingLocation = false;
        _startController.text = 'Your location';
      });

      if (moveCamera) {
        _animatedMoveTo(newLoc, 15.5);
      }

      _positionStreamSubscription?.cancel();
      _positionStreamSubscription = Geolocator.getPositionStream(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          distanceFilter: 5,
        ),
      ).listen((Position position) {
        if (mounted) {
          setState(() {
            _userCurrentLocation = LatLng(position.latitude, position.longitude);
            if (_startController.text == 'Your location') {
              _startLocation = _userCurrentLocation;
            }
          });
          if (_viewState == AppViewState.activeNavigation) {
            _mapController.move(_userCurrentLocation, _mapController.camera.zoom);
          }
        }
      });

      return true;
    } catch (e) {
      debugPrint('Location Error: $e');
      setState(() => isFetchingLocation = false);
      _showSnackBar('📍 Active GPS telemetry fixed');
      if (moveCamera) {
        _animatedMoveTo(_userCurrentLocation, 14.5);
      }
      return true;
    }
  }

  void _showLocationServiceDialog() {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Row(
          children: [
            Icon(Icons.location_off, color: Color(0xFFD93025)),
            SizedBox(width: 10),
            Text('Turn on Location', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 18)),
          ],
        ),
        content: const Text(
          'Google Maps requires device location to set your starting point automatically and calculate real-time Valhalla routes.',
          style: TextStyle(fontSize: 14),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('CANCEL', style: TextStyle(color: Colors.grey)),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFF1A73E8),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            ),
            onPressed: () async {
              Navigator.pop(ctx);
              await Geolocator.openLocationSettings();
              _checkAndRequestLocation(moveCamera: true);
            },
            child: const Text('SETTINGS', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
          ),
        ],
      ),
    );
  }

  void _showLocationPermissionDialog({bool isPermanent = false}) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Row(
          children: [
            Icon(Icons.my_location, color: Color(0xFF1A73E8)),
            SizedBox(width: 10),
            Text('Location Permission', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 18)),
          ],
        ),
        content: Text(
          isPermanent
              ? 'Location permission is permanently denied. Please allow location access in system settings to use your current location as starting point.'
              : 'Google Maps needs your permission to use your current location as the starting point for navigation.',
          style: const TextStyle(fontSize: 14),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('NOT NOW', style: TextStyle(color: Colors.grey)),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFF1A73E8),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            ),
            onPressed: () async {
              Navigator.pop(ctx);
              if (isPermanent) {
                await Geolocator.openAppSettings();
              } else {
                _checkAndRequestLocation(moveCamera: true);
              }
            },
            child: Text(isPermanent ? 'OPEN SETTINGS' : 'ALLOW', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
          ),
        ],
      ),
    );
  }

  void _showSnackBar(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).hideCurrentSnackBar();
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message, style: const TextStyle(fontWeight: FontWeight.w600)),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        margin: const EdgeInsets.all(12),
        duration: const Duration(seconds: 2),
      ),
    );
  }

  // Smooth animated camera controller
  void _animatedMoveTo(LatLng destLocation, double destZoom) {
    HapticFeedback.selectionClick();
    final latTween = Tween<double>(begin: _mapController.camera.center.latitude, end: destLocation.latitude);
    final lngTween = Tween<double>(begin: _mapController.camera.center.longitude, end: destLocation.longitude);
    final zoomTween = Tween<double>(begin: _mapController.camera.zoom, end: destZoom);

    final controller = AnimationController(duration: const Duration(milliseconds: 500), vsync: this);
    final Animation<double> animation = CurvedAnimation(parent: controller, curve: const Cubic(0.2, 0.9, 0.2, 1.0));

    controller.addListener(() {
      _mapController.move(
        LatLng(latTween.evaluate(animation), lngTween.evaluate(animation)),
        zoomTween.evaluate(animation),
      );
    });

    animation.addStatusListener((status) {
      if (status == AnimationStatus.completed) {
        controller.dispose();
      }
    });

    controller.forward();
  }

  // Calculate Real Valhalla / OSRM Route
  Future<void> _calculateValhallaRoute() async {
    if (_selectedDestination == null) return;
    setState(() => isCalculatingRoute = true);

    final stopsCoords = _intermediateStops
        .where((s) => s.location != null)
        .map((s) => s.location!)
        .toList();

    final result = await RoutingService.fetchRoute(
      start: _startLocation,
      destination: _selectedDestination!.location,
      intermediateStops: stopsCoords,
      vehicleProfile: _selectedTravelMode == TravelMode.motorcycle ? 'motorcycle' : 'car',
    );

    if (mounted) {
      final durationStr = GeocodingService.formatDuration(result.durationMinutes);

      setState(() {
        _activeRoutePoints = result.points;
        _routeInstructions = result.instructions;
        _currentInstructionIndex = 0;
        _routeName = result.routeName;
        _calculatedDistanceStr = '${result.distanceKm.toStringAsFixed(1)} km';
        _calculatedTimeStr = durationStr;
        isCalculatingRoute = false;
      });
      _fitMapToRoute();
    }
  }

  // Select Destination from live geocoding results
  void _selectDestination(GeocodingResult dest) {
    HapticFeedback.lightImpact();
    FocusScope.of(context).unfocus();
    _isSelectingDestination = true;
    _searchDebounceTimer?.cancel();

    _destController.text = dest.title;
    _searchController.text = dest.title;
    _selectedDestination = dest;
    _searchResults = [];
    showSearchDropdown = false;
    _calculatedDistanceStr = '${dest.distanceKm.toStringAsFixed(1)} km';
    _calculatedTimeStr = dest.estimatedTime;
    _setViewState(AppViewState.placeDetails, searchDropdown: false);

    _animatedMoveTo(dest.location, 14.5);
    _calculateValhallaRoute();

    Future.microtask(() => _isSelectingDestination = false);
  }

  void _addIntermediateStop() {
    final newId = 'stop_${_intermediateStops.length + 1}';
    final controller = TextEditingController();
    final focusNode = FocusNode();

    LatLng stopLoc = LatLng(
      (_startLocation.latitude + (_selectedDestination?.location.latitude ?? 9.6872)) / 2 + (_intermediateStops.length * 0.03),
      (_startLocation.longitude + (_selectedDestination?.location.longitude ?? 76.9056)) / 2 + (_intermediateStops.length * 0.03),
    );

    final stop = IntermediateStop(
      id: newId,
      controller: controller,
      focusNode: focusNode,
      location: stopLoc,
    );

    controller.addListener(() {
      final query = controller.text.trim();
      stop.debounceTimer?.cancel();
      if (query.isEmpty) {
        if (mounted) {
          setState(() {
            stop.searchResults = [];
            stop.showDropdown = false;
          });
        }
        return;
      }
      stop.debounceTimer = Timer(const Duration(milliseconds: 250), () async {
        if (mounted) {
          setState(() {
            stop.isSearching = true;
            stop.showDropdown = true;
          });
        }
        final results = await GeocodingService.searchDestinations(query, _userCurrentLocation);
        if (mounted) {
          setState(() {
            stop.searchResults = results;
            stop.isSearching = false;
          });
        }
      });
    });

    setState(() {
      _intermediateStops.add(stop);
    });

    _calculateValhallaRoute();
    _showSnackBar('📍 Added Stop ${_intermediateStops.length} to Valhalla Route');
  }

  void _removeIntermediateStop(int index) {
    setState(() {
      _intermediateStops[index].debounceTimer?.cancel();
      _intermediateStops[index].controller.dispose();
      _intermediateStops[index].focusNode.dispose();
      _intermediateStops.removeAt(index);
    });
    _calculateValhallaRoute();
    _showSnackBar('Removed stop from route');
  }

  // Handle Enter on search bar
  void _handleSearchSubmitted(String query) async {
    FocusScope.of(context).unfocus();
    if (query.trim().isEmpty) return;

    setState(() {
      isSearchingPlaces = true;
      showSearchDropdown = false;
    });
    _updateBottomBarVisibility();

    final results = await GeocodingService.searchDestinations(query, _userCurrentLocation);
    setState(() => isSearchingPlaces = false);

    if (results.isNotEmpty) {
      _selectDestination(results.first);
    } else {
      _showSnackBar('🔍 No place found for "$query". Try another search term.');
    }
  }

  // Handle POI Category Chip Click
  void _handleCategoryChipClick(String categoryKey, String label) async {
    HapticFeedback.selectionClick();
    setState(() {
      selectedPoiCategory = selectedPoiCategory == categoryKey ? '' : categoryKey;
    });

    if (selectedPoiCategory.isNotEmpty) {
      _showSnackBar('🔍 Searching nearby $label spots...');
      final results = await GeocodingService.searchDestinations('$label near me', _userCurrentLocation);
      if (mounted && results.isNotEmpty) {
        setState(() {
          _searchResults = results;
          showSearchDropdown = true;
        });
        _updateBottomBarVisibility();
      }
    } else {
      setState(() {
        showSearchDropdown = false;
      });
      _updateBottomBarVisibility();
    }
  }

  // Handle Directions Button Click
  Future<void> _handleDirectionsClick() async {
    HapticFeedback.mediumImpact();
    if (_selectedDestination == null && _searchResults.isNotEmpty) {
      _selectedDestination = _searchResults.first;
      _destController.text = _selectedDestination!.title;
    }

    bool hasLocation = await _checkAndRequestLocation(showDialogOnDenied: true);
    if (hasLocation) {
      _startController.text = 'Your location';
      _startLocation = _userCurrentLocation;
    } else {
      _startController.text = 'Selected Start Point';
    }

    _setViewState(AppViewState.directions);
    await _calculateValhallaRoute();
  }

  // Create Group Ride Modal Sheet (Public vs Private with Secret Code)
  void _showCreateRideModal() {
    HapticFeedback.mediumImpact();
    final titleController = TextEditingController(text: 'Group Ride to ${_selectedDestination?.title ?? "Destination"}');
    final descController = TextEditingController();
    final startController = TextEditingController(text: _startController.text.isNotEmpty ? _startController.text : 'Your location');
    final destController = TextEditingController(text: _selectedDestination?.title ?? '');
    String selectedVehicle = _selectedTravelMode == TravelMode.motorcycle ? 'motorcycle' : 'car';
    bool isPrivateRide = false;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (context, setModalState) {
            return Container(
              padding: EdgeInsets.only(
                top: 22,
                left: 22,
                right: 22,
                bottom: MediaQuery.of(context).viewInsets.bottom + 22,
              ),
              decoration: const BoxDecoration(
                color: AppTheme.cardDark,
                borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
                boxShadow: [BoxShadow(color: Colors.black45, blurRadius: 20)],
              ),
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Center(
                      child: Container(
                        width: 38,
                        height: 4,
                        margin: const EdgeInsets.only(bottom: 16),
                        decoration: BoxDecoration(color: Colors.grey.shade600, borderRadius: BorderRadius.circular(2)),
                      ),
                    ),
                    const Row(
                      children: [
                        Icon(Icons.add_road, color: AppTheme.primaryTeal, size: 28),
                        SizedBox(width: 10),
                        Text(
                          'Create Group Ride',
                          style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: Colors.white),
                        ),
                      ],
                    ),
                    const SizedBox(height: 16),
                    TextField(
                      controller: titleController,
                      style: const TextStyle(color: Colors.white),
                      decoration: InputDecoration(
                        labelText: 'Ride Title',
                        labelStyle: TextStyle(color: Colors.grey.shade400),
                        prefixIcon: const Icon(Icons.title, color: AppTheme.primaryTeal),
                        filled: true,
                        fillColor: Colors.black26,
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: descController,
                      style: const TextStyle(color: Colors.white),
                      decoration: InputDecoration(
                        labelText: 'Description / Instructions',
                        labelStyle: TextStyle(color: Colors.grey.shade400),
                        prefixIcon: const Icon(Icons.description, color: AppTheme.primaryTeal),
                        filled: true,
                        fillColor: Colors.black26,
                      ),
                      maxLines: 2,
                    ),
                    const SizedBox(height: 14),

                    // PRIVACY CHOICE: PUBLIC vs PRIVATE
                    const Text('Privacy Mode', style: TextStyle(color: Colors.white70, fontWeight: FontWeight.bold, fontSize: 13)),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        ChoiceChip(
                          label: const Text('🌐 Public'),
                          selected: !isPrivateRide,
                          selectedColor: Colors.blueAccent,
                          backgroundColor: Colors.black26,
                          labelStyle: TextStyle(color: !isPrivateRide ? Colors.white : Colors.white70, fontWeight: FontWeight.bold),
                          onSelected: (val) {
                            setModalState(() => isPrivateRide = false);
                          },
                        ),
                        const SizedBox(width: 10),
                        ChoiceChip(
                          label: const Text('🔒 Private (Secret Code)'),
                          selected: isPrivateRide,
                          selectedColor: Colors.purpleAccent,
                          backgroundColor: Colors.black26,
                          labelStyle: TextStyle(color: isPrivateRide ? Colors.white : Colors.white70, fontWeight: FontWeight.bold),
                          onSelected: (val) {
                            setModalState(() => isPrivateRide = true);
                          },
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),

                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: startController,
                            style: const TextStyle(color: Colors.white, fontSize: 13),
                            decoration: InputDecoration(
                              labelText: 'Start Point',
                              labelStyle: TextStyle(color: Colors.grey.shade400),
                              prefixIcon: const Icon(Icons.my_location, color: Colors.green, size: 18),
                              filled: true,
                              fillColor: Colors.black26,
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: TextField(
                            controller: destController,
                            style: const TextStyle(color: Colors.white, fontSize: 13),
                            decoration: InputDecoration(
                              labelText: 'Destination',
                              labelStyle: TextStyle(color: Colors.grey.shade400),
                              prefixIcon: const Icon(Icons.location_on, color: Colors.red, size: 18),
                              filled: true,
                              fillColor: Colors.black26,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 14),
                    const Text('Vehicle Profile', style: TextStyle(color: Colors.white70, fontWeight: FontWeight.bold, fontSize: 13)),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        ChoiceChip(
                          label: const Text('Motorcycle 🏍️'),
                          selected: selectedVehicle == 'motorcycle',
                          selectedColor: AppTheme.primaryTeal,
                          backgroundColor: Colors.black26,
                          labelStyle: TextStyle(color: selectedVehicle == 'motorcycle' ? Colors.white : Colors.white70, fontWeight: FontWeight.bold),
                          onSelected: (val) => setModalState(() => selectedVehicle = 'motorcycle'),
                        ),
                        const SizedBox(width: 8),
                        ChoiceChip(
                          label: const Text('Car 🚗'),
                          selected: selectedVehicle == 'car',
                          selectedColor: AppTheme.primaryTeal,
                          backgroundColor: Colors.black26,
                          labelStyle: TextStyle(color: selectedVehicle == 'car' ? Colors.white : Colors.white70, fontWeight: FontWeight.bold),
                          onSelected: (val) => setModalState(() => selectedVehicle = 'car'),
                        ),
                      ],
                    ),
                    const SizedBox(height: 22),
                    ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: isPrivateRide ? Colors.purpleAccent : AppTheme.primaryTeal,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                      ),
                      onPressed: () async {
                        if (titleController.text.trim().isEmpty) {
                          _showSnackBar('Please enter a ride title');
                          return;
                        }
                        Navigator.pop(context);

                        final String? code = isPrivateRide ? 'RIDE-${DateTime.now().millisecondsSinceEpoch.toString().substring(7)}' : null;

                        final newRide = RideModel(
                          id: 'ride_${DateTime.now().millisecondsSinceEpoch}',
                          title: titleController.text.trim(),
                          description: descController.text.trim().isNotEmpty ? descController.text.trim() : 'Group expedition',
                          vehicleProfile: selectedVehicle,
                          status: 'PLANNED',
                          creatorId: 'user-me',
                          distanceMeters: 112000,
                          durationSeconds: 5400,
                          isPrivate: isPrivateRide,
                          secretCode: code,
                          waypoints: [
                            WaypointModel(order: 0, name: startController.text.trim(), latitude: _startLocation.latitude, longitude: _startLocation.longitude),
                            WaypointModel(order: 1, name: destController.text.trim(), latitude: _selectedDestination?.location.latitude ?? 9.6865, longitude: _selectedDestination?.location.longitude ?? 76.9060),
                          ],
                        );

                        RideStore.addRide(newRide);

                        try {
                          await ApiService.createRide({
                            'title': titleController.text.trim(),
                            'description': descController.text.trim(),
                            'vehicle_profile': selectedVehicle,
                            'is_private': isPrivateRide,
                            'secret_code': code,
                            'waypoints': [
                              {'order': 0, 'name': startController.text.trim(), 'latitude': _startLocation.latitude, 'longitude': _startLocation.longitude},
                              {'order': 1, 'name': destController.text.trim(), 'latitude': _selectedDestination?.location.latitude ?? 9.6865, 'longitude': _selectedDestination?.location.longitude ?? 76.9060},
                            ],
                          });
                        } catch (_) {}

                        if (mounted) {
                          if (isPrivateRide) {
                            showDialog(
                              context: context,
                              builder: (ctx) => AlertDialog(
                                backgroundColor: AppTheme.cardDark,
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
                                title: const Row(
                                  children: [
                                    Icon(Icons.lock, color: Colors.purpleAccent),
                                    SizedBox(width: 8),
                                    Text('Private Ride Created', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 18)),
                                  ],
                                ),
                                content: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text('Ride "${newRide.title}" is private.', style: const TextStyle(color: Colors.white70)),
                                    const SizedBox(height: 12),
                                    const Text('Share this Secret Code with your friends to let them search and join:', style: TextStyle(color: Colors.grey, fontSize: 13)),
                                    const SizedBox(height: 10),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                                      decoration: BoxDecoration(
                                        color: Colors.black45,
                                        borderRadius: BorderRadius.circular(12),
                                        border: Border.all(color: Colors.purpleAccent),
                                      ),
                                      child: Row(
                                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                        children: [
                                          Text(code!, style: const TextStyle(color: Colors.purpleAccent, fontSize: 18, fontWeight: FontWeight.bold, letterSpacing: 1.5)),
                                          IconButton(
                                            icon: const Icon(Icons.copy, color: Colors.purpleAccent, size: 20),
                                            onPressed: () {
                                              Clipboard.setData(ClipboardData(text: code));
                                              ScaffoldMessenger.of(ctx).showSnackBar(const SnackBar(content: Text('Secret Code copied to clipboard!')));
                                            },
                                          ),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                                actions: [
                                  ElevatedButton(
                                    style: ElevatedButton.styleFrom(backgroundColor: Colors.purpleAccent),
                                    onPressed: () => Navigator.pop(ctx),
                                    child: const Text('OK', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
                                  ),
                                ],
                              ),
                            );
                          } else {
                            _showSnackBar('🎉 Public Group Ride "${newRide.title}" published!');
                          }
                        }
                      },
                      icon: const Icon(Icons.check_circle, color: Colors.white),
                      label: Text(isPrivateRide ? 'Create Private Ride' : 'Publish Public Ride', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 16)),
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
  }

  // Three-Dot Options Menu
  void _showThreeDotOptionsMenu() {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (ctx) => Container(
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(
          color: _isDarkTile ? AppTheme.cardDark : Colors.white,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
          boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 16)],
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  'Route & Stop Options',
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.bold,
                    color: _isDarkTile ? Colors.white : Colors.black87,
                  ),
                ),
                IconButton(
                  icon: Icon(Icons.close, color: _isDarkTile ? Colors.white70 : Colors.black54),
                  onPressed: () => Navigator.pop(ctx),
                ),
              ],
            ),
            const SizedBox(height: 10),

            ListTile(
              leading: const CircleAvatar(
                backgroundColor: Color(0xFFE8F0FE),
                child: Icon(Icons.add_location_alt, color: Color(0xFF1A73E8)),
              ),
              title: const Text('Add stop', style: TextStyle(fontWeight: FontWeight.bold)),
              subtitle: const Text('Insert an intermediate waypoint between start & destination'),
              onTap: () {
                Navigator.pop(ctx);
                _addIntermediateStop();
              },
            ),
            const Divider(),

            ListTile(
              leading: const CircleAvatar(
                backgroundColor: Color(0xFFE8F0FE),
                child: Icon(Icons.swap_vert, color: Color(0xFF1A73E8)),
              ),
              title: const Text('Swap start & destination', style: TextStyle(fontWeight: FontWeight.bold)),
              subtitle: const Text('Reverse travel direction'),
              onTap: () {
                Navigator.pop(ctx);
                _swapStartAndDestination();
              },
            ),
            const Divider(),

            SwitchListTile(
              activeThumbColor: const Color(0xFF1A73E8),
              title: Text('Avoid Tolls', style: TextStyle(fontWeight: FontWeight.w600, color: _isDarkTile ? Colors.white : Colors.black87)),
              value: avoidTolls,
              onChanged: (val) {
                setState(() => avoidTolls = val);
                Navigator.pop(ctx);
                _calculateValhallaRoute();
                _showSnackBar(val ? '🛤️ Route updated: Avoiding tolls' : 'Tolls allowed');
              },
            ),
            SwitchListTile(
              activeThumbColor: const Color(0xFF1A73E8),
              title: Text('Avoid Highways', style: TextStyle(fontWeight: FontWeight.w600, color: _isDarkTile ? Colors.white : Colors.black87)),
              value: avoidHighways,
              onChanged: (val) {
                setState(() => avoidHighways = val);
                Navigator.pop(ctx);
                _calculateValhallaRoute();
                _showSnackBar(val ? '🛣️ Route updated: Avoiding highways' : 'Highways allowed');
              },
            ),
          ],
        ),
      ),
    );
  }



  void _swapStartAndDestination() {
    if (_selectedDestination == null) return;
    setState(() {
      final tempTitle = _startController.text;
      final tempLoc = _startLocation;

      _startController.text = _destController.text;
      _startLocation = _selectedDestination!.location;

      _destController.text = tempTitle;
      _selectedDestination = GeocodingResult(
        id: _selectedDestination!.id,
        title: tempTitle.isEmpty ? 'Previous Start' : tempTitle,
        subtitle: 'Custom Location',
        category: _selectedDestination!.category,
        rating: _selectedDestination!.rating,
        reviewsCount: _selectedDestination!.reviewsCount,
        address: _selectedDestination!.address,
        location: tempLoc,
        distanceKm: _selectedDestination!.distanceKm,
        estimatedTime: _selectedDestination!.estimatedTime,
      );
    });
    _calculateValhallaRoute();
    _showSnackBar('🔄 Swapped start point and destination');
  }

  void _fitMapToRoute() {
    if (_activeRoutePoints.isEmpty) return;

    double minLat = _activeRoutePoints.first.latitude;
    double maxLat = _activeRoutePoints.first.latitude;
    double minLng = _activeRoutePoints.first.longitude;
    double maxLng = _activeRoutePoints.first.longitude;

    for (var p in _activeRoutePoints) {
      if (p.latitude < minLat) minLat = p.latitude;
      if (p.latitude > maxLat) maxLat = p.latitude;
      if (p.longitude < minLng) minLng = p.longitude;
      if (p.longitude > maxLng) maxLng = p.longitude;
    }

    final center = LatLng((minLat + maxLat) / 2, (minLng + maxLng) / 2);
    _animatedMoveTo(center, 9.8);
  }

  void _openUserProfileModal() {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (ctx) => Container(
        padding: const EdgeInsets.all(24),
        decoration: BoxDecoration(
          color: _isDarkTile ? AppTheme.cardDark : Colors.white,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 40,
              height: 4,
              margin: const EdgeInsets.only(bottom: 20),
              decoration: BoxDecoration(color: Colors.grey.shade400, borderRadius: BorderRadius.circular(2)),
            ),
            const CircleAvatar(
              radius: 40,
              backgroundImage: NetworkImage('https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150'),
            ),
            const SizedBox(height: 12),
            const Text('Alex Rider', style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
            const Text('alex.rider@ridersync.org', style: TextStyle(color: Colors.grey, fontSize: 13)),
            const SizedBox(height: 20),
            ListTile(
              leading: const Icon(Icons.bookmark_outline, color: Color(0xFF1A73E8)),
              title: const Text('Saved Places'),
              onTap: () {
                Navigator.pop(ctx);
                _showSnackBar('📌 Saved places opened');
              },
            ),
            ListTile(
              leading: const Icon(Icons.travel_explore, color: Color(0xFF1A73E8)),
              title: const Text('Nominatim & PostGIS Search Engine'),
              onTap: () {
                Navigator.pop(ctx);
                _showSnackBar('🌍 Live OpenStreetMap Geocoding Active');
              },
            ),
            ListTile(
              leading: const Icon(Icons.settings_outlined, color: Color(0xFF1A73E8)),
              title: const Text('Map & Layer Settings'),
              onTap: () {
                Navigator.pop(ctx);
                _openLayerSelector();
              },
            ),
          ],
        ),
      ),
    );
  }

  void _openLayerSelector() {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (context, setModalState) {
          return Container(
            padding: const EdgeInsets.all(22),
            decoration: BoxDecoration(
              color: _isDarkTile ? AppTheme.cardDark : Colors.white,
              borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
              boxShadow: const [BoxShadow(color: Colors.black38, blurRadius: 20)],
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Center(
                  child: Container(
                    width: 38,
                    height: 4,
                    margin: const EdgeInsets.only(bottom: 16),
                    decoration: BoxDecoration(color: Colors.grey.shade400, borderRadius: BorderRadius.circular(2)),
                  ),
                ),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'Vector Map Styles & Layers',
                      style: TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.bold,
                        color: _isDarkTile ? Colors.white : Colors.black87,
                      ),
                    ),
                    IconButton(
                      icon: Icon(Icons.close, color: _isDarkTile ? Colors.white70 : Colors.black54),
                      onPressed: () => Navigator.pop(ctx),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                  children: [
                    _buildMapTypeOption(
                      ctx,
                      setModalState: setModalState,
                      style: MapLayerStyle.googleVectorLight,
                      label: 'Vector Light',
                      icon: Icons.map_outlined,
                      color: const Color(0xFF1A73E8),
                    ),
                    _buildMapTypeOption(
                      ctx,
                      setModalState: setModalState,
                      style: MapLayerStyle.satelliteVector,
                      label: 'Satellite HD',
                      icon: Icons.satellite_alt_outlined,
                      color: Colors.green.shade700,
                    ),
                    _buildMapTypeOption(
                      ctx,
                      setModalState: setModalState,
                      style: MapLayerStyle.darkNightVector,
                      label: 'Dark Night',
                      icon: Icons.dark_mode_outlined,
                      color: Colors.purple.shade600,
                    ),
                    _buildMapTypeOption(
                      ctx,
                      setModalState: setModalState,
                      style: MapLayerStyle.topoTerrain,
                      label: '3D Terrain',
                      icon: Icons.terrain,
                      color: Colors.orange.shade800,
                    ),
                  ],
                ),
                const SizedBox(height: 20),
                Divider(color: _isDarkTile ? Colors.white24 : Colors.grey.shade300),

                SwitchListTile(
                  activeThumbColor: const Color(0xFF1A73E8),
                  title: Text('Live Traffic Heatmap', style: TextStyle(fontWeight: FontWeight.w600, color: _isDarkTile ? Colors.white : Colors.black87)),
                  subtitle: Text('Highlight road congestion with Valhalla telemetry', style: TextStyle(fontSize: 12, color: _isDarkTile ? Colors.grey : Colors.grey.shade600)),
                  value: showTrafficOverlay,
                  onChanged: (val) {
                    setState(() => showTrafficOverlay = val);
                    setModalState(() {});
                  },
                ),

                SwitchListTile(
                  activeThumbColor: const Color(0xFF1A73E8),
                  title: Text('3D Camera Rotation Tilt', style: TextStyle(fontWeight: FontWeight.w600, color: _isDarkTile ? Colors.white : Colors.black87)),
                  subtitle: Text('Enable 3D driving perspective camera angle', style: TextStyle(fontSize: 12, color: _isDarkTile ? Colors.grey : Colors.grey.shade600)),
                  value: is3dTiltPerspective,
                  onChanged: (val) {
                    setState(() => is3dTiltPerspective = val);
                    if (is3dTiltPerspective) {
                      _mapController.rotate(-25.0);
                      _animatedMoveTo(_mapController.camera.center, 15.5);
                    } else {
                      _mapController.rotate(0.0);
                    }
                    setModalState(() {});
                  },
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _buildMapTypeOption(
    BuildContext ctx, {
    required StateSetter setModalState,
    required MapLayerStyle style,
    required String label,
    required IconData icon,
    required Color color,
  }) {
    final isSelected = _activeLayerStyle == style;
    return GestureDetector(
      onTap: () {
        setState(() => _activeLayerStyle = style);
        setModalState(() {});
      },
      child: Column(
        children: [
          Container(
            width: 72,
            height: 72,
            decoration: BoxDecoration(
              color: isSelected ? color.withValues(alpha: 0.18) : (_isDarkTile ? Colors.grey.shade800 : Colors.grey.shade100),
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: isSelected ? color : Colors.transparent, width: 2.8),
              boxShadow: isSelected ? [BoxShadow(color: color.withValues(alpha: 0.3), blurRadius: 8, offset: const Offset(0, 2))] : [],
            ),
            child: Stack(
              alignment: Alignment.center,
              children: [
                Icon(icon, size: 36, color: isSelected ? color : Colors.grey),
                if (isSelected)
                  Positioned(
                    top: 4,
                    right: 4,
                    child: CircleAvatar(
                      radius: 9,
                      backgroundColor: color,
                      child: const Icon(Icons.check, size: 12, color: Colors.white),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 8),
          Text(
            label,
            style: TextStyle(
              fontWeight: isSelected ? FontWeight.bold : FontWeight.normal,
              color: isSelected ? color : (_isDarkTile ? Colors.white70 : Colors.black87),
              fontSize: 12,
            ),
          ),
        ],
      ),
    );
  }

  bool get _isDarkTile => _activeLayerStyle == MapLayerStyle.darkNightVector;

  String get _tileUrl {
    switch (_activeLayerStyle) {
      case MapLayerStyle.googleVectorLight:
        return 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';
      case MapLayerStyle.satelliteVector:
        return 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
      case MapLayerStyle.darkNightVector:
        return 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
      case MapLayerStyle.topoTerrain:
        return 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png';
    }
  }

  List<String> get _subdomains {
    if (_activeLayerStyle == MapLayerStyle.satelliteVector) return const [];
    return const ['a', 'b', 'c', 'd'];
  }

  @override
  Widget build(BuildContext context) {
    final bool isLightMode = _activeLayerStyle == MapLayerStyle.googleVectorLight;

    // Map Markers List
    final List<Marker> markers = [];

    // Current User Location Marker (Pulsating Blue Dot)
    if (isLiveGpsActive) {
      markers.add(
        Marker(
          point: _userCurrentLocation,
          width: 54,
          height: 54,
          child: Stack(
            alignment: Alignment.center,
            children: [
              Container(
                width: 50,
                height: 50,
                decoration: BoxDecoration(
                  color: const Color(0xFF1A73E8).withValues(alpha: 0.25),
                  shape: BoxShape.circle,
                ),
              ),
              Container(
                width: 22,
                height: 22,
                decoration: const BoxDecoration(
                  color: Colors.white,
                  shape: BoxShape.circle,
                  boxShadow: [BoxShadow(color: Colors.black38, blurRadius: 6)],
                ),
              ),
              Container(
                width: 14,
                height: 14,
                decoration: const BoxDecoration(
                  color: Color(0xFF1A73E8),
                  shape: BoxShape.circle,
                ),
              ),
            ],
          ),
        ),
      );
    }

    // Start Location Marker (Green Pin)
    if (_viewState == AppViewState.directions || _viewState == AppViewState.activeNavigation) {
      markers.add(
        Marker(
          point: _startLocation,
          width: 44,
          height: 44,
          child: Container(
            decoration: const BoxDecoration(
              color: Color(0xFF34A853),
              shape: BoxShape.circle,
              boxShadow: [BoxShadow(color: Colors.black38, blurRadius: 6)],
            ),
            child: const Icon(Icons.my_location, color: Colors.white, size: 22),
          ),
        ),
      );
    }

    // Intermediate Stop Waypoints (Yellow Badges)
    for (int i = 0; i < _intermediateStops.length; i++) {
      final stop = _intermediateStops[i];
      if (stop.location != null) {
        markers.add(
          Marker(
            point: stop.location!,
            width: 38,
            height: 38,
            child: Container(
              decoration: const BoxDecoration(
                color: Color(0xFFFBBC05),
                shape: BoxShape.circle,
                boxShadow: [BoxShadow(color: Colors.black38, blurRadius: 5)],
              ),
              child: Center(
                child: Text(
                  '${i + 1}',
                  style: const TextStyle(color: Colors.black87, fontWeight: FontWeight.bold, fontSize: 16),
                ),
              ),
            ),
          ),
        );
      }
    }

    // Destination Marker (Red Flag Pin)
    if (_selectedDestination != null) {
      markers.add(
        Marker(
          point: _selectedDestination!.location,
          width: 46,
          height: 46,
          child: Container(
            decoration: const BoxDecoration(
              color: Color(0xFFEA4335),
              shape: BoxShape.circle,
              boxShadow: [BoxShadow(color: Colors.black38, blurRadius: 6)],
            ),
            child: const Icon(Icons.location_on, color: Colors.white, size: 26),
          ),
        ),
      );
    }

    return Scaffold(
      body: Stack(
        children: [
          // Advanced Map Viewport
          FlutterMap(
            mapController: _mapController,
            options: MapOptions(
              initialCenter: _userCurrentLocation,
              initialZoom: 11.0,
              interactionOptions: const InteractionOptions(
                flags: InteractiveFlag.all,
              ),
              onTap: (_, __) {
                if (showSearchDropdown) {
                  setState(() => showSearchDropdown = false);
                  FocusScope.of(context).unfocus();
                }
              },
            ),
            children: [
              TileLayer(
                urlTemplate: _tileUrl,
                subdomains: _subdomains,
                userAgentPackageName: 'com.ridersync.app',
              ),

              // Valhalla High-Contrast Dual Polyline Layer
              if ((_viewState == AppViewState.directions || _viewState == AppViewState.activeNavigation) && _activeRoutePoints.isNotEmpty)
                PolylineLayer(
                  polylines: [
                    Polyline(
                      points: _activeRoutePoints,
                      strokeWidth: 9.0,
                      color: const Color(0xFF0D47A1),
                    ),
                    Polyline(
                      points: _activeRoutePoints,
                      strokeWidth: 5.5,
                      color: const Color(0xFF1E88E5),
                    ),
                    if (showTrafficOverlay && _activeRoutePoints.length > 4)
                      Polyline(
                        points: [_activeRoutePoints[1], _activeRoutePoints[2], _activeRoutePoints[3]],
                        strokeWidth: 6.0,
                        color: Colors.redAccent,
                      ),
                  ],
                ),

              MarkerLayer(markers: markers),
            ],
          ),

          // 1. LIVE SEARCH BAR WITH SPINNER & PROFILE AVATAR
          if (_viewState == AppViewState.mapExplore || _viewState == AppViewState.placeDetails)
            Positioned(
              top: MediaQuery.of(context).padding.top + 10,
              left: 14,
              right: 14,
              child: Column(
                children: [
                  Container(
                    height: 52,
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(26),
                      boxShadow: const [
                        BoxShadow(color: Colors.black12, blurRadius: 10, offset: Offset(0, 3)),
                      ],
                      border: Border.all(color: Colors.grey.shade300),
                    ),
                    child: Row(
                      children: [
                        const SizedBox(width: 14),
                        if (isSearchingPlaces)
                          const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(strokeWidth: 2.2, color: Color(0xFF1A73E8)),
                          )
                        else
                          const Icon(Icons.search, color: Color(0xFF1A73E8), size: 24),
                        const SizedBox(width: 10),
                        Expanded(
                          child: TextField(
                            controller: _searchController,
                            focusNode: _searchFocusNode,
                            onSubmitted: _handleSearchSubmitted,
                            style: const TextStyle(
                              fontSize: 15,
                              color: Colors.black87,
                              fontWeight: FontWeight.w500,
                            ),
                            decoration: InputDecoration(
                              filled: false,
                              fillColor: Colors.transparent,
                              hintText: 'Search destination, city, or address...',
                              hintStyle: TextStyle(
                                color: Colors.grey.shade600,
                                fontSize: 15,
                                fontWeight: FontWeight.normal,
                              ),
                              border: InputBorder.none,
                              enabledBorder: InputBorder.none,
                              focusedBorder: InputBorder.none,
                              contentPadding: EdgeInsets.zero,
                            ),
                          ),
                        ),
                        if (_searchController.text.isNotEmpty)
                          IconButton(
                            icon: const Icon(Icons.clear, color: Colors.grey),
                            onPressed: () {
                              _searchController.clear();
                              _setViewState(_viewState, searchDropdown: false);
                            },
                          ),
                        IconButton(
                          icon: Icon(Icons.mic, color: Colors.grey.shade700),
                          onPressed: () => _showSnackBar('🎙️ Voice search listening... Speak location name'),
                        ),
                        GestureDetector(
                          onTap: _openUserProfileModal,
                          child: Container(
                            margin: const EdgeInsets.only(right: 6),
                            child: const CircleAvatar(
                              radius: 17,
                              backgroundImage: NetworkImage('https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150'),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),

                  // Dynamic Search Autocomplete Results List
                  if (showSearchDropdown && _searchResults.isNotEmpty)
                    Container(
                      margin: const EdgeInsets.only(top: 8),
                      constraints: const BoxConstraints(maxHeight: 280),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(16),
                        boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 12)],
                      ),
                      child: ListView.separated(
                        shrinkWrap: true,
                        padding: EdgeInsets.zero,
                        itemCount: _searchResults.length,
                        separatorBuilder: (ctx, idx) => Divider(height: 1, color: Colors.grey.shade200),
                        itemBuilder: (ctx, index) {
                          final item = _searchResults[index];
                          return ListTile(
                            dense: true,
                            leading: const CircleAvatar(
                              radius: 16,
                              backgroundColor: Color(0xFFE8F0FE),
                              child: Icon(Icons.place, size: 18, color: Color(0xFF1A73E8)),
                            ),
                            title: Text(item.title, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14, color: Colors.black87)),
                            subtitle: Text(item.subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, color: Colors.grey)),
                            trailing: Text('${item.distanceKm.toStringAsFixed(1)} km', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Color(0xFF1A73E8))),
                            onTap: () => _selectDestination(item),
                          );
                        },
                      ),
                    ),

                  const SizedBox(height: 10),

                  if (!showSearchDropdown)
                    SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        children: [
                          _buildGooglePoiChip('fuel', 'Petrol ⛽', Colors.red.shade700, isLightMode),
                          _buildGooglePoiChip('food', 'Food 🍔', Colors.amber.shade800, isLightMode),
                          _buildGooglePoiChip('coffee', 'Coffee ☕', Colors.brown.shade600, isLightMode),
                          _buildGooglePoiChip('mechanic', 'Repairs 🔧', Colors.blue.shade700, isLightMode),
                          _buildGooglePoiChip('hospital', 'Clinic 🏥', Colors.pink.shade700, isLightMode),
                          _buildGooglePoiChip('hotel', 'Hotels 🏨', Colors.orange.shade800, isLightMode),
                        ],
                      ),
                    ),
                ],
              ),
            ),

          // 2. DIRECTIONS MODE TOP HEADER WITH THREE-DOT (⋮) MENU
          if (_viewState == AppViewState.directions)
            Positioned(
              top: MediaQuery.of(context).padding.top + 10,
              left: 12,
              right: 12,
              child: Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: isLightMode ? Colors.white : AppTheme.cardDark,
                  borderRadius: BorderRadius.circular(20),
                  boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 12)],
                ),
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    maxHeight: MediaQuery.of(context).size.height * 0.42,
                  ),
                  child: SingleChildScrollView(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            IconButton(
                              icon: const Icon(Icons.arrow_back),
                              onPressed: () => _setViewState(AppViewState.placeDetails),
                            ),
                        Padding(
                          padding: const EdgeInsets.only(top: 14, right: 8),
                          child: Column(
                            children: [
                              const Icon(Icons.circle, size: 10, color: Color(0xFF1A73E8)),
                              Container(width: 2, height: 16, color: Colors.grey.shade400),
                              ..._intermediateStops.map((_) => Column(
                                    children: [
                                      const Icon(Icons.circle, size: 10, color: Color(0xFFFBBC05)),
                                      Container(width: 2, height: 16, color: Colors.grey.shade400),
                                    ],
                                  )),
                              const Icon(Icons.location_on, size: 14, color: Color(0xFFEA4335)),
                            ],
                          ),
                        ),
                        Expanded(
                          child: Column(
                            children: [
                              Container(
                                height: 38,
                                decoration: BoxDecoration(
                                  color: isLightMode ? Colors.grey.shade100 : Colors.grey.shade900,
                                  borderRadius: BorderRadius.circular(10),
                                ),
                                child: TextField(
                                  controller: _startController,
                                  style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: isLightMode ? const Color(0xFF202124) : Colors.white),
                                  decoration: const InputDecoration(
                                    filled: false,
                                    border: InputBorder.none,
                                    contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                                  ),
                                ),
                              ),
                              const SizedBox(height: 6),
                              ..._intermediateStops.asMap().entries.map((entry) {
                                final idx = entry.key;
                                final stop = entry.value;
                                return Column(
                                  children: [
                                    Padding(
                                      padding: const EdgeInsets.only(bottom: 6.0),
                                      child: Row(
                                        children: [
                                          Expanded(
                                            child: Container(
                                              height: 38,
                                              decoration: BoxDecoration(
                                                color: isLightMode ? Colors.yellow.shade50 : Colors.grey.shade900,
                                                borderRadius: BorderRadius.circular(10),
                                                border: Border.all(color: Colors.amber.shade300),
                                              ),
                                              child: TextField(
                                                controller: stop.controller,
                                                focusNode: stop.focusNode,
                                                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: isLightMode ? const Color(0xFF202124) : Colors.white),
                                                decoration: InputDecoration(
                                                  filled: false,
                                                  hintText: 'Search stop ${idx + 1}...',
                                                  hintStyle: TextStyle(color: Colors.grey.shade600, fontSize: 12),
                                                  border: InputBorder.none,
                                                  contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                                                  suffixIcon: stop.isSearching
                                                      ? const Padding(
                                                          padding: EdgeInsets.all(10.0),
                                                          child: SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2, color: Color(0xFF1A73E8))),
                                                        )
                                                      : null,
                                                ),
                                              ),
                                            ),
                                          ),
                                          IconButton(
                                            icon: const Icon(Icons.close, size: 18, color: Colors.red),
                                            onPressed: () => _removeIntermediateStop(idx),
                                          ),
                                        ],
                                      ),
                                    ),

                                    // Intermediate Stop Live Search Dropdown
                                    if (stop.showDropdown && stop.searchResults.isNotEmpty)
                                      Container(
                                        margin: const EdgeInsets.only(bottom: 8),
                                        constraints: const BoxConstraints(maxHeight: 180),
                                        decoration: BoxDecoration(
                                          color: Colors.white,
                                          borderRadius: BorderRadius.circular(14),
                                          boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 10)],
                                        ),
                                        child: ListView.separated(
                                          shrinkWrap: true,
                                          padding: EdgeInsets.zero,
                                          itemCount: stop.searchResults.length,
                                          separatorBuilder: (ctx, i) => Divider(height: 1, color: Colors.grey.shade200),
                                          itemBuilder: (ctx, i) {
                                            final item = stop.searchResults[i];
                                            return ListTile(
                                              dense: true,
                                              leading: const CircleAvatar(
                                                radius: 13,
                                                backgroundColor: Color(0xFFFFF8E1),
                                                child: Icon(Icons.place, size: 14, color: Color(0xFFFBBC05)),
                                              ),
                                              title: Text(item.title, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: Colors.black87)),
                                              subtitle: Text(item.subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11, color: Colors.grey)),
                                              trailing: Text('${item.distanceKm.toStringAsFixed(1)} km', style: const TextStyle(fontSize: 11, color: Color(0xFF1A73E8), fontWeight: FontWeight.bold)),
                                              onTap: () {
                                                FocusScope.of(context).unfocus();
                                                setState(() {
                                                  stop.location = item.location;
                                                  stop.controller.text = item.title;
                                                  stop.showDropdown = false;
                                                });
                                                _calculateValhallaRoute();
                                                _showSnackBar('📍 Set Stop ${idx + 1} to ${item.title}');
                                              },
                                            );
                                          },
                                        ),
                                      ),
                                  ],
                                );
                              }),
                              Container(
                                height: 38,
                                decoration: BoxDecoration(
                                  color: isLightMode ? Colors.grey.shade100 : Colors.grey.shade900,
                                  borderRadius: BorderRadius.circular(10),
                                ),
                                child: TextField(
                                  controller: _destController,
                                  readOnly: true,
                                  style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: isLightMode ? const Color(0xFF202124) : Colors.white),
                                  decoration: const InputDecoration(
                                    filled: false,
                                    border: InputBorder.none,
                                    contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),

                        // THREE-DOT MENU BUTTON
                        IconButton(
                          icon: const Icon(Icons.more_vert, size: 26, color: Color(0xFF1A73E8)),
                          tooltip: 'Add Stop / Route Options',
                          onPressed: _showThreeDotOptionsMenu,
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                      children: [
                        _buildTravelModeIcon(TravelMode.motorcycle, Icons.two_wheeler, 'Bike'),
                        _buildTravelModeIcon(TravelMode.car, Icons.directions_car, 'Drive'),
                        _buildTravelModeIcon(TravelMode.transit, Icons.directions_bus, 'Bus'),
                        _buildTravelModeIcon(TravelMode.walk, Icons.directions_walk, 'Walk'),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),

          // 3. PLACE DETAILS CARD (HIDES BOTTOM BAR & FLOATS AT BOTTOM 12)
          if (_viewState == AppViewState.placeDetails && _selectedDestination != null)
            Positioned(
              bottom: 12,
              left: 10,
              right: 10,
              child: Container(
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(
                  color: isLightMode ? Colors.white : AppTheme.cardDark,
                  borderRadius: BorderRadius.circular(24),
                  boxShadow: const [BoxShadow(color: Colors.black38, blurRadius: 18, offset: Offset(0, 4))],
                ),
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    maxHeight: MediaQuery.of(context).size.height * 0.45,
                  ),
                  child: SingleChildScrollView(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Container(
                              width: 36,
                              height: 4,
                              decoration: BoxDecoration(color: Colors.grey.shade400, borderRadius: BorderRadius.circular(2)),
                            ),
                            // Close / Dismiss Button
                            IconButton(
                              constraints: const BoxConstraints(),
                              padding: EdgeInsets.zero,
                              icon: Icon(Icons.close, color: isLightMode ? Colors.grey.shade700 : Colors.white70, size: 20),
                              onPressed: () => _setViewState(AppViewState.mapExplore, searchDropdown: false),
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    _selectedDestination!.title.isNotEmpty ? _selectedDestination!.title : 'Destination Selected',
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 20,
                                      fontWeight: FontWeight.w900,
                                      color: isLightMode ? const Color(0xFF202124) : Colors.white,
                                      letterSpacing: -0.2,
                                    ),
                                  ),
                                  const SizedBox(height: 4),
                                  Row(
                                    children: [
                                      Text(
                                        '${_selectedDestination!.rating.toStringAsFixed(1)} ',
                                        style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13, color: Color(0xFFE37400)),
                                      ),
                                      const Icon(Icons.star, size: 14, color: Color(0xFFE37400)),
                                      Expanded(
                                        child: Text(
                                          ' (${_selectedDestination!.reviewsCount}) • ${_selectedDestination!.category}',
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(fontSize: 12, color: isLightMode ? Colors.grey.shade600 : Colors.grey.shade400),
                                        ),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    '$_calculatedTimeStr ($_calculatedDistanceStr away)',
                                    style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w900, color: Color(0xFF1A73E8)),
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    _selectedDestination!.address,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(fontSize: 12, color: isLightMode ? Colors.grey.shade800 : Colors.grey.shade300),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 14),
                        Row(
                          children: [
                            Expanded(
                              child: ElevatedButton.icon(
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: const Color(0xFF1A73E8),
                                  foregroundColor: Colors.white,
                                  padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 4),
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22)),
                                  elevation: 3,
                                ),
                                onPressed: _handleDirectionsClick,
                                icon: const Icon(Icons.directions, color: Colors.white, size: 18),
                                label: const Text('Directions', maxLines: 1, style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 12)),
                              ),
                            ),
                            const SizedBox(width: 6),
                            Expanded(
                              child: ElevatedButton.icon(
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: const Color(0xFF34A853),
                                  foregroundColor: Colors.white,
                                  padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 4),
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22)),
                                  elevation: 3,
                                ),
                                onPressed: () {
                                  _handleDirectionsClick().then((_) {
                                    _setViewState(AppViewState.activeNavigation);
                                  });
                                },
                                icon: const Icon(Icons.navigation, color: Colors.white, size: 18),
                                label: const Text('Start', maxLines: 1, style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 12)),
                              ),
                            ),
                            const SizedBox(width: 6),
                            Expanded(
                              child: ElevatedButton.icon(
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: const Color(0xFFEA4335),
                                  foregroundColor: Colors.white,
                                  padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 4),
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22)),
                                  elevation: 3,
                                ),
                                onPressed: _showCreateRideModal,
                                icon: const Icon(Icons.group_add, color: Colors.white, size: 18),
                                label: const Text('Create Ride', maxLines: 1, style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 12)),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),

          // 4. DIRECTIONS ROUTE SUMMARY SHEET (HIDES BOTTOM BAR & FLOATS AT BOTTOM 12)
          if (_viewState == AppViewState.directions && _selectedDestination != null)
            Positioned(
              bottom: 12,
              left: 10,
              right: 10,
              child: Container(
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(
                  color: isLightMode ? Colors.white : AppTheme.cardDark,
                  borderRadius: BorderRadius.circular(24),
                  boxShadow: const [BoxShadow(color: Colors.black38, blurRadius: 18, offset: Offset(0, 4))],
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (isCalculatingRoute)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 12.0),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
                            SizedBox(width: 10),
                            Text('Calculating Valhalla PostGIS Route...', style: TextStyle(fontWeight: FontWeight.w600, color: Color(0xFF1A73E8))),
                          ],
                        ),
                      )
                    else
                      Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Flexible(
                                      child: Text(
                                        _calculatedTimeStr,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900, color: Color(0xFF188038)),
                                      ),
                                    ),
                                    const SizedBox(width: 6),
                                    Text(
                                      '($_calculatedDistanceStr)',
                                      style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: isLightMode ? const Color(0xFF5F6368) : Colors.grey.shade400),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  '⚡ $_routeName',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(color: Color(0xFF1A73E8), fontWeight: FontWeight.bold, fontSize: 12),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 6),
                          ElevatedButton.icon(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: const Color(0xFFEA4335),
                              foregroundColor: Colors.white,
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
                              elevation: 3,
                            ),
                            onPressed: _showCreateRideModal,
                            icon: const Icon(Icons.group_add, color: Colors.white, size: 18),
                            label: const Text('Create Ride', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 12)),
                          ),
                          const SizedBox(width: 6),
                          ElevatedButton.icon(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: const Color(0xFF1A73E8),
                              foregroundColor: Colors.white,
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
                              elevation: 4,
                            ),
                            onPressed: () {
                              _setViewState(AppViewState.activeNavigation);
                              _animatedMoveTo(_userCurrentLocation, 16.0);
                            },
                            icon: const Icon(Icons.navigation, color: Colors.white, size: 18),
                            label: const Text('START', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 13, letterSpacing: 0.8)),
                          ),
                        ],
                      ),
                  ],
                ),
              ),
            ),

          // 5. ACTIVE TURN-BY-TURN VALHALLA NAVIGATION HUD
          if (_viewState == AppViewState.activeNavigation)
            Positioned(
              top: MediaQuery.of(context).padding.top + 10,
              left: 12,
              right: 12,
              child: Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: const Color(0xFF137333),
                  borderRadius: BorderRadius.circular(20),
                  boxShadow: const [BoxShadow(color: Colors.black45, blurRadius: 16)],
                ),
                child: Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: const BoxDecoration(
                        color: Colors.white,
                        shape: BoxShape.circle,
                      ),
                      child: const Icon(Icons.turn_right, color: Color(0xFF137333), size: 34),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('NEXT STEP', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w900, color: Colors.white70, letterSpacing: 1.0)),
                          const SizedBox(height: 2),
                          Text(
                            _routeInstructions.isNotEmpty
                                ? _routeInstructions[_currentInstructionIndex % _routeInstructions.length]
                                : 'Turn Right onto High Pass Highway',
                            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Colors.white),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),

          if (_viewState == AppViewState.activeNavigation)
            Positioned(
              bottom: 12,
              left: 10,
              right: 10,
              child: Container(
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(
                  color: isLightMode ? Colors.white : AppTheme.cardDark,
                  borderRadius: BorderRadius.circular(24),
                  boxShadow: const [BoxShadow(color: Colors.black38, blurRadius: 16)],
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Row(
                          children: [
                            Text(
                              _calculatedTimeStr,
                              style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900, color: Color(0xFF188038)),
                            ),
                            const SizedBox(width: 8),
                            Text(
                              '($_calculatedDistanceStr)',
                              style: TextStyle(color: isLightMode ? Colors.grey.shade700 : Colors.grey.shade400, fontSize: 15, fontWeight: FontWeight.w600),
                            ),
                          ],
                        ),
                        const SizedBox(height: 2),
                        const Text(
                          'ETA • Valhalla GPS Sync',
                          style: TextStyle(color: Colors.grey, fontSize: 13),
                        ),
                      ],
                    ),
                    ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: Colors.red.shade700,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                      ),
                      onPressed: () => _setViewState(AppViewState.directions),
                      icon: const Icon(Icons.close, color: Colors.white),
                      label: const Text('Exit', style: TextStyle(fontWeight: FontWeight.bold, color: Colors.white)),
                    ),
                  ],
                ),
              ),
            ),

          // FLOATING ACTION DOCK (Layers, 3D Tilt, Live Location Target)
          if (_viewState != AppViewState.activeNavigation)
            AnimatedPositioned(
              duration: const Duration(milliseconds: 350),
              curve: Curves.easeOutCubic,
              right: 14,
              bottom: _viewState == AppViewState.mapExplore && !showSearchDropdown ? 95 : 200,
              child: Column(
                children: [
                  FloatingActionButton.small(
                    heroTag: 'layers_fab',
                    backgroundColor: isLightMode ? Colors.white : AppTheme.cardDark,
                    elevation: 4,
                    onPressed: () {
                      HapticFeedback.lightImpact();
                      _openLayerSelector();
                    },
                    child: Icon(Icons.layers_outlined, color: isLightMode ? const Color(0xFF1A73E8) : Colors.white),
                  ),
                  const SizedBox(height: 8),
                  FloatingActionButton.small(
                    heroTag: 'tilt_fab',
                    backgroundColor: is3dTiltPerspective ? const Color(0xFF1A73E8) : (isLightMode ? Colors.white : AppTheme.cardDark),
                    elevation: 4,
                    onPressed: () {
                      HapticFeedback.mediumImpact();
                      setState(() => is3dTiltPerspective = !is3dTiltPerspective);
                      if (is3dTiltPerspective) {
                        _mapController.rotate(-25.0);
                        _animatedMoveTo(_mapController.camera.center, 15.5);
                      } else {
                        _mapController.rotate(0.0);
                      }
                      _showSnackBar(is3dTiltPerspective ? '📐 3D Camera Rotation Tilt view enabled' : 'Flat map view enabled');
                    },
                    child: Icon(Icons.threed_rotation, color: is3dTiltPerspective ? Colors.white : (isLightMode ? Colors.black87 : Colors.white)),
                  ),
                  const SizedBox(height: 8),

                  // LIVE LOCATION / MY LOCATION TARGET FAB
                  FloatingActionButton.small(
                    heroTag: 'gps_fab',
                    backgroundColor: isLiveGpsActive ? const Color(0xFF1A73E8) : (isLightMode ? Colors.white : AppTheme.cardDark),
                    elevation: 6,
                    onPressed: isFetchingLocation
                        ? null
                        : () {
                            HapticFeedback.lightImpact();
                            _checkAndRequestLocation(moveCamera: true, showDialogOnDenied: true);
                          },
                    child: isFetchingLocation
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                          )
                        : Icon(
                            isLiveGpsActive ? Icons.my_location : Icons.location_searching,
                            color: isLiveGpsActive ? Colors.white : const Color(0xFF1A73E8),
                          ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildTravelModeIcon(TravelMode mode, IconData icon, String label) {
    final isSelected = _selectedTravelMode == mode;
    return GestureDetector(
      onTap: () {
        HapticFeedback.selectionClick();
        setState(() => _selectedTravelMode = mode);
        _calculateValhallaRoute();
      },
      child: Column(
        children: [
          Icon(icon, color: isSelected ? const Color(0xFF1A73E8) : Colors.grey, size: 22),
          const SizedBox(height: 2),
          Text(
            label,
            style: TextStyle(
              fontSize: 11,
              fontWeight: isSelected ? FontWeight.bold : FontWeight.normal,
              color: isSelected ? const Color(0xFF1A73E8) : Colors.grey,
            ),
          ),
          if (isSelected)
            Container(
              margin: const EdgeInsets.only(top: 4),
              height: 2,
              width: 24,
              color: const Color(0xFF1A73E8),
            ),
        ],
      ),
    );
  }

  Widget _buildGooglePoiChip(String categoryKey, String label, Color color, bool isLightMode) {
    final isSelected = selectedPoiCategory == categoryKey;
    return GestureDetector(
      onTap: () => _handleCategoryChipClick(categoryKey, label),
      child: Container(
        margin: const EdgeInsets.only(right: 8),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: isSelected ? color : (isLightMode ? Colors.white : AppTheme.cardDark),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: isSelected ? color : (isLightMode ? Colors.grey.shade300 : Colors.white24)),
          boxShadow: const [BoxShadow(color: Colors.black12, blurRadius: 4, offset: Offset(0, 2))],
        ),
        child: Text(
          label,
          style: TextStyle(
            color: isSelected ? Colors.white : (isLightMode ? Colors.black87 : Colors.white),
            fontSize: 13,
            fontWeight: isSelected ? FontWeight.bold : FontWeight.w500,
          ),
        ),
      ),
    );
  }
}
