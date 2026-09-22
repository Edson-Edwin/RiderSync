import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:http/http.dart' as http;
import 'package:web_socket_channel/web_socket_channel.dart';
import 'package:fixnum/fixnum.dart';
import '../proto/location.pb.dart';
import '../services/api_service.dart';

class LiveTrackingScreen extends StatefulWidget {
  final String rideId;
  final String userId;
  final String token;

  const LiveTrackingScreen({
    Key? key,
    required this.rideId,
    required this.userId,
    required this.token,
  }) : super(key: key);

  @override
  _LiveTrackingScreenState createState() => _LiveTrackingScreenState();
}

class _LiveTrackingScreenState extends State<LiveTrackingScreen> {
  final MapController _mapController = MapController();
  WebSocketChannel? _wsChannel;
  http.Client? _sseClient;
  
  Map<String, LocationBroadcast> _liveLocations = {};
  LocationBroadcast? _myLocation;
  Timer? _gpsTimer;

  // Simulate movement
  double currentLat = 12.9716;
  double currentLng = 77.5946;

  @override
  void initState() {
    super.initState();
    _connectSSE();
    _connectWebSocket();
    _startSimulatedGPS();
  }

  @override
  void dispose() {
    _gpsTimer?.cancel();
    _wsChannel?.sink.close();
    _sseClient?.close();
    super.dispose();
  }

  void _connectWebSocket() {
    // Determine the base WebSocket URL based on HTTP scheme
    final scheme = ApiService.wsBaseUrl.startsWith('https') ? 'wss' : 'ws';
    final hostPort = ApiService.wsBaseUrl.replaceFirst(RegExp(r'^https?://'), '');
    final wsUrl = Uri.parse('$scheme://$hostPort/api/v1/ws/ingest?token=${widget.token}');
    _wsChannel = WebSocketChannel.connect(wsUrl);
  }

  void _connectSSE() async {
    final sseUrl = Uri.parse('${ApiService.wsBaseUrl}/ws/tracking?ride_id=${widget.rideId}&token=${widget.token}');
    _sseClient = http.Client();
    try {
      final request = http.Request('GET', sseUrl)
        ..headers['Accept'] = 'text/event-stream'
        ..headers['Cache-Control'] = 'no-cache';
      
      final response = await _sseClient!.send(request);
      
      response.stream.transform(utf8.decoder).transform(const LineSplitter()).listen((line) {
        if (line.startsWith('data: ')) {
          final data = line.substring(6);
          try {
            final Map<String, dynamic> json = jsonDecode(data);
            final loc = LocationBroadcast.create()
              ..userId = json['user_id']
              ..rideId = json['ride_id']
              ..latitude = json['latitude']
              ..longitude = json['longitude']
              ..speedKmh = json['speed_kmh']
              ..heading = json['heading'];
            
            setState(() {
              _liveLocations[loc.userId] = loc;
            });
          } catch (e) {
            print('Error parsing SSE data: $e');
          }
        }
      });
    } catch (e) {
      print('SSE Connection failed: $e');
    }
  }

  void _startSimulatedGPS() {
    _gpsTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      // Move slightly
      currentLat += 0.0001;
      currentLng += 0.0001;

      final myLoc = LocationUpdate.create()
        ..userId = widget.userId
        ..rideId = widget.rideId
        ..latitude = currentLat
        ..longitude = currentLng
        ..speedKmh = 64.0
        ..heading = 45.0
        ..timestamp = Int64(DateTime.now().millisecondsSinceEpoch);

      _myLocation = LocationBroadcast.create()
        ..userId = myLoc.userId
        ..rideId = myLoc.rideId
        ..latitude = myLoc.latitude
        ..longitude = myLoc.longitude
        ..speedKmh = myLoc.speedKmh
        ..heading = myLoc.heading;
        
      if (mounted) setState(() {
        _liveLocations[widget.userId] = _myLocation!;
      });

      _wsChannel?.sink.add(myLoc.writeToBuffer());
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        children: [
          // The Dark Map
          FlutterMap(
            mapController: _mapController,
            options: MapOptions(
              initialCenter: LatLng(currentLat, currentLng),
              initialZoom: 15.0,
            ),
            children: [
              TileLayer(
                urlTemplate: 'https://cartodb-basemaps-{s}.global.ssl.fastly.net/dark_all/{z}/{x}/{y}.png',
                subdomains: const ['a', 'b', 'c', 'd'],
                userAgentPackageName: 'com.ridersync.mobile',
              ),
              MarkerLayer(
                markers: _liveLocations.values.map((loc) {
                  final isMe = loc.userId == widget.userId;
                  return Marker(
                    width: 60,
                    height: 60,
                    point: LatLng(loc.latitude, loc.longitude),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                          decoration: BoxDecoration(
                            color: isMe ? Colors.white : Colors.grey[800],
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Text(
                            isMe ? 'You' : loc.userId.substring(0, min(3, loc.userId.length)).toUpperCase(),
                            style: TextStyle(
                              color: isMe ? Colors.black : Colors.white,
                              fontSize: 10,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                        ),
                        const SizedBox(height: 4),
                        Container(
                          width: 24,
                          height: 24,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: isMe ? Colors.white : Colors.grey[800],
                            border: Border.all(color: Colors.black, width: 2),
                          ),
                          child: Icon(
                            Icons.sports_motorsports,
                            size: 14,
                            color: isMe ? Colors.black : Colors.white,
                          ),
                        ),
                      ],
                    ),
                  );
                }).toList(),
              ),
            ],
          ),

          // Top Header
          Positioned(
            top: 50,
            left: 20,
            right: 20,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Icon(Icons.arrow_back, color: Colors.white),
                Column(
                  children: [
                    const Text('RiderSync Live', style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold)),
                    Text('GROUP RIDE: Mountain Pass', style: TextStyle(color: Colors.grey[400], fontSize: 12)),
                  ],
                ),
                const Icon(Icons.settings, color: Colors.white),
              ],
            ),
          ),

          // Sleek Bottom Sheet
          Positioned(
            bottom: 0,
            left: 0,
            right: 0,
            child: Container(
              padding: const EdgeInsets.all(24),
              decoration: BoxDecoration(
                color: Colors.black.withOpacity(0.9),
                borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
                border: Border(top: BorderSide(color: Colors.grey[800]!, width: 1)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Text('Glacier Mountain Pass', style: TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 4),
                  Row(
                    children: [
                      Text('19.4 mi total', style: TextStyle(color: Colors.grey[400], fontSize: 12)),
                      const SizedBox(width: 12),
                      Text('27 mins remaining', style: TextStyle(color: Colors.grey[400], fontSize: 12)),
                    ],
                  ),
                  const SizedBox(height: 24),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      _buildStatBlock('SPEED', '${_myLocation?.speedKmh.toInt() ?? 0} mph', Colors.white, 24),
                      _buildStatBlock('AVG SPEED', '51 mph', Colors.grey[300]!, 16),
                      _buildStatBlock('ALTITUDE', '3,450 ft', Colors.grey[300]!, 16),
                    ],
                  ),
                  const SizedBox(height: 24),
                  Text('Group Members (${_liveLocations.length} Active)', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 16),
                  ..._liveLocations.values.map((loc) {
                    final isMe = loc.userId == widget.userId;
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 12.0),
                      child: Row(
                        children: [
                          CircleAvatar(
                            backgroundColor: isMe ? Colors.white : Colors.grey[800],
                            radius: 16,
                            child: Text(loc.userId[0].toUpperCase(), style: TextStyle(color: isMe ? Colors.black : Colors.white, fontWeight: FontWeight.bold)),
                          ),
                          const SizedBox(width: 12),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(isMe ? '${loc.userId} (You)' : loc.userId, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600)),
                              Row(
                                children: [
                                  Container(width: 6, height: 6, decoration: const BoxDecoration(color: Colors.green, shape: BoxShape.circle)),
                                  const SizedBox(width: 4),
                                  Text(isMe ? 'Active, Leading' : 'Active', style: TextStyle(color: Colors.grey[400], fontSize: 12)),
                                ],
                              )
                            ],
                          ),
                          const Spacer(),
                          Text('${loc.speedKmh.toInt()} mph', style: TextStyle(color: Colors.grey[300])),
                        ],
                      ),
                    );
                  }).toList()
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildStatBlock(String label, String value, Color valueColor, double valueSize) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: TextStyle(color: Colors.grey[500], fontSize: 10, letterSpacing: 1.2)),
        const SizedBox(height: 4),
        Text(value, style: TextStyle(color: valueColor, fontSize: valueSize, fontWeight: FontWeight.bold)),
      ],
    );
  }
}
