import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

class MapExplorerScreen extends StatefulWidget {
  const MapExplorerScreen({super.key});

  @override
  State<MapExplorerScreen> createState() => _MapExplorerScreenState();
}

class _MapExplorerScreenState extends State<MapExplorerScreen> {
  bool isNavigating = false;
  bool isLiveGpsActive = false;
  bool is3DView = false;
  String selectedPoiCategory = '';
  bool isSheetExpanded = true;

  final TextEditingController _startController = TextEditingController(text: 'Kollam, Kerala');
  final TextEditingController _destController = TextEditingController(text: 'Vagamon Heights');

  List<String> stopovers = [];
  bool calculating = false;
  String routeSummary = '124.5 km • 2 hrs 35 mins';

  void _calculateRoute() async {
    setState(() => calculating = true);
    await Future.delayed(const Duration(milliseconds: 800));
    setState(() {
      calculating = false;
      routeSummary = '128.2 km • 2 hrs 42 mins';
    });
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('⚡ Route recalculated via GraphHopper Engine!')),
      );
    }
  }

  void _addStopover() {
    setState(() {
      stopovers.add('Stopover ${stopovers.length + 1}');
    });
  }

  void _togglePoiCategory(String cat) {
    setState(() {
      if (selectedPoiCategory == cat) {
        selectedPoiCategory = '';
      } else {
        selectedPoiCategory = cat;
      }
    });
    if (selectedPoiCategory.isNotEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('🔍 Scanning nearby ${cat.toUpperCase()} spots via OSM...')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Stack(
        children: [
          // Simulated Interactive Map Canvas Viewport
          Container(
            color: const Color(0xFF1E293B),
            child: Center(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(
                    is3DView ? Icons.threed_rotation : Icons.map_outlined,
                    size: 80,
                    color: AppTheme.primaryTeal.withOpacity(0.4),
                  ),
                  const SizedBox(height: 12),
                  Text(
                    'OSM & MapLibre Vector Map Canvas',
                    style: TextStyle(
                      color: Colors.grey.shade400,
                      fontWeight: FontWeight.bold,
                      fontSize: 16,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    isLiveGpsActive
                        ? '📡 Live Telemetry Active: (8.8932° N, 76.5864° E)'
                        : 'Tap GPS floating button to lock device location',
                    style: TextStyle(
                      color: isLiveGpsActive ? AppTheme.accentGreen : Colors.grey.shade600,
                      fontSize: 13,
                    ),
                  ),
                ],
              ),
            ),
          ),

          // POI Category Scroll Chips at Top
          if (!isNavigating)
            Positioned(
              top: 50,
              left: 12,
              right: 12,
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    _buildPoiChip('fuel', 'Fuel ⛽', Colors.redAccent),
                    _buildPoiChip('mechanic', 'Mechanic 🔧', Colors.blueAccent),
                    _buildPoiChip('food', 'Food 🍔', Colors.amber),
                    _buildPoiChip('hospital', 'Clinic 🏥', Colors.pinkAccent),
                    _buildPoiChip('atm', 'ATM 💳', Colors.green),
                    _buildPoiChip('hotel', 'Stay 🏨', Colors.orangeAccent),
                  ],
                ),
              ),
            ),

          // Navigation Mode Top Header Banner
          if (isNavigating)
            Positioned(
              top: 50,
              left: 16,
              right: 16,
              child: Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: AppTheme.primaryTeal,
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
                      child: const Icon(Icons.navigation, color: AppTheme.primaryTeal, size: 28),
                    ),
                    const SizedBox(width: 14),
                    const Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('NEXT MANEUVER', style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Colors.white70)),
                          SizedBox(height: 2),
                          Text('In 400m, Turn Right onto High Pass Highway', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Colors.white)),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),

          // Navigation Mode Bottom HUD
          if (isNavigating)
            Positioned(
              bottom: 24,
              left: 16,
              right: 16,
              child: Container(
                padding: const EdgeInsets.all(20),
                decoration: BoxDecoration(
                  color: AppTheme.cardDark,
                  borderRadius: BorderRadius.circular(24),
                  border: Border.all(color: Colors.white24),
                  boxShadow: const [BoxShadow(color: Colors.black54, blurRadius: 20)],
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: const [
                        Text('45 mins', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900, color: AppTheme.primaryTeal)),
                        SizedBox(height: 2),
                        Text('28.4 km remaining', style: TextStyle(color: Colors.grey, fontSize: 13)),
                      ],
                    ),
                    ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(backgroundColor: AppTheme.accentCrimson),
                      onPressed: () => setState(() => isNavigating = false),
                      icon: const Icon(Icons.stop),
                      label: const Text('Exit Ride'),
                    ),
                  ],
                ),
              ),
            ),

          // Uber-Style Mobile Route Planner Bottom Sheet
          if (!isNavigating)
            Positioned(
              bottom: 0,
              left: 0,
              right: 0,
              child: Container(
                padding: const EdgeInsets.all(16),
                decoration: const BoxDecoration(
                  color: AppTheme.cardDark,
                  borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
                  boxShadow: [BoxShadow(color: Colors.black45, blurRadius: 20)],
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    // Drag Handle Bar
                    GestureDetector(
                      onTap: () => setState(() => isSheetExpanded = !isSheetExpanded),
                      child: Container(
                        width: 36,
                        height: 5,
                        margin: const EdgeInsets.only(bottom: 12),
                        decoration: BoxDecoration(
                          color: Colors.grey.shade600,
                          borderRadius: BorderRadius.circular(3),
                        ),
                      ),
                    ),

                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Row(
                          children: [
                            Icon(Icons.explore, color: AppTheme.primaryTeal),
                            SizedBox(width: 8),
                            Text('Route Planner', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                          ],
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                          decoration: BoxDecoration(
                            color: AppTheme.primaryTeal.withOpacity(0.15),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Text(
                            routeSummary,
                            style: const TextStyle(color: AppTheme.primaryTeal, fontWeight: FontWeight.bold, fontSize: 12),
                          ),
                        ),
                      ],
                    ),

                    if (isSheetExpanded) ...[
                      const SizedBox(height: 14),

                      // Waypoint Inputs
                      TextField(
                        controller: _startController,
                        decoration: const InputDecoration(
                          labelText: '🟢 Starting Location',
                          prefixIcon: Icon(Icons.my_location, color: AppTheme.primaryTeal),
                        ),
                      ),
                      const SizedBox(height: 10),

                      ...stopovers.map((stop) => Padding(
                            padding: const EdgeInsets.only(bottom: 10.0),
                            child: TextField(
                              decoration: InputDecoration(
                                labelText: '🔵 $stop',
                                prefixIcon: const Icon(Icons.location_on, color: Colors.blueAccent),
                              ),
                            ),
                          )),

                      TextField(
                        controller: _destController,
                        decoration: const InputDecoration(
                          labelText: '🟠 Destination',
                          prefixIcon: Icon(Icons.flag, color: AppTheme.accentAmber),
                        ),
                      ),
                      const SizedBox(height: 14),

                      Row(
                        children: [
                          OutlinedButton.icon(
                            onPressed: _addStopover,
                            icon: const Icon(Icons.add, size: 18),
                            label: const Text('+ Stop'),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: ElevatedButton.icon(
                              onPressed: calculating ? null : _calculateRoute,
                              icon: const Icon(Icons.alt_route),
                              label: Text(calculating ? 'Calculating...' : 'Recalculate'),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),

                      SizedBox(
                        width: double.infinity,
                        child: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: AppTheme.accentGreen,
                            padding: const EdgeInsets.symmetric(vertical: 14),
                          ),
                          onPressed: () => setState(() => isNavigating = true),
                          icon: const Icon(Icons.play_arrow),
                          label: const Text('START RIDE NAVIGATION'),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),

          // Floating Action Buttons (FAB Dock)
          if (!isNavigating)
            Positioned(
              right: 16,
              bottom: isSheetExpanded ? 360 : 120,
              child: Column(
                children: [
                  FloatingActionButton.small(
                    heroTag: 'gps_fab',
                    backgroundColor: isLiveGpsActive ? AppTheme.primaryTeal : AppTheme.cardDark,
                    onPressed: () {
                      setState(() => isLiveGpsActive = !isLiveGpsActive);
                    },
                    child: Icon(Icons.gps_fixed, color: isLiveGpsActive ? Colors.white : AppTheme.primaryTeal),
                  ),
                  const SizedBox(height: 8),
                  FloatingActionButton.small(
                    heroTag: 'camera_fab',
                    backgroundColor: is3DView ? AppTheme.primaryTeal : AppTheme.cardDark,
                    onPressed: () {
                      setState(() => is3DView = !is3DView);
                    },
                    child: const Icon(Icons.view_in_ar, color: Colors.white),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildPoiChip(String category, String label, Color color) {
    final isSelected = selectedPoiCategory == category;
    return GestureDetector(
      onTap: () => _togglePoiCategory(category),
      child: Container(
        margin: const EdgeInsets.only(right: 8),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: isSelected ? AppTheme.primaryTeal : AppTheme.cardDark,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: isSelected ? AppTheme.primaryTeal : color.withOpacity(0.5)),
          boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 6)],
        ),
        child: Text(
          label,
          style: TextStyle(
            color: isSelected ? Colors.white : Colors.white70,
            fontSize: 13,
            fontWeight: FontWeight.bold,
          ),
        ),
      ),
    );
  }
}
