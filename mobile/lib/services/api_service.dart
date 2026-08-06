import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../models/user_model.dart';
import '../models/ride_model.dart';
import '../models/motorcycle_model.dart';
import '../models/emergency_contact_model.dart';

class ApiService {
  // Configurable base URL for FastAPI backend injected via String.fromEnvironment or set dynamically at runtime
static String _baseUrl = const String.fromEnvironment(
  'API_BASE_URL',
  defaultValue: 'http://192.168.1.8:8000/api/v1', // <-- Computer's Wi-Fi / LAN IP address
);
  static String get baseUrl => _baseUrl;

  static void setBaseUrl(String url) {
    _baseUrl = url;
  }

  static String? _authToken;
  static const _storage = FlutterSecureStorage();
  static const _tokenKey = 'ridersync_auth_token';

  static Future<void> initToken() async {
    try {
      _authToken = await _storage.read(key: _tokenKey);
    } catch (_) {
      _authToken = null;
    }
  }

  static Future<void> setAuthToken(String? token) async {
    _authToken = token;
    if (token != null) {
      await _storage.write(key: _tokenKey, value: token);
    } else {
      await _storage.delete(key: _tokenKey);
    }
  }

  static Future<bool> validateToken() async {
    if (_authToken == null || _authToken!.isEmpty) return false;
    try {
      await getProfile();
      return true;
    } catch (_) {
      await setAuthToken(null);
      return false;
    }
  }

  static String? get authToken => _authToken;

  static Map<String, String> get _headers => {
        'Content-Type': 'application/json',
        if (_authToken != null) 'Authorization': 'Bearer $_authToken',
      };

  // Auth Endpoints
  static Future<Map<String, dynamic>> login(String email, String password) async {
    final response = await http.post(
      Uri.parse('$baseUrl/auth/token'),
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: {'username': email, 'password': password},
    );

    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      final token = data['access_token'];
      await setAuthToken(token);
      return data;
    } else {
      throw Exception('Login failed: ${response.body}');
    }
  }

  static Future<Map<String, dynamic>> register(Map<String, dynamic> payload) async {
    final response = await http.post(
      Uri.parse('$baseUrl/auth/register'),
      headers: _headers,
      body: json.encode(payload),
    );

    if (response.statusCode == 201 || response.statusCode == 200) {
      return json.decode(response.body);
    } else {
      throw Exception('Registration failed: ${response.body}');
    }
  }

  static Future<UserModel> getProfile() async {
    final response = await http.get(
      Uri.parse('$baseUrl/users/me'),
      headers: _headers,
    );

    if (response.statusCode == 200) {
      return UserModel.fromJson(json.decode(response.body));
    } else {
      throw Exception('Failed to load profile');
    }
  }

  // Rides Endpoints
  static Future<List<RideModel>> listRides() async {
    final response = await http.get(
      Uri.parse('$baseUrl/rides'),
      headers: _headers,
    );

    if (response.statusCode == 200) {
      final List data = json.decode(response.body);
      return data.map((json) => RideModel.fromJson(json)).toList();
    } else {
      throw Exception('Failed to load rides');
    }
  }

  static Future<RideModel> createRide(Map<String, dynamic> payload) async {
    final response = await http.post(
      Uri.parse('$baseUrl/rides'),
      headers: _headers,
      body: json.encode(payload),
    );

    if (response.statusCode == 201 || response.statusCode == 200) {
      return RideModel.fromJson(json.decode(response.body));
    } else {
      throw Exception('Failed to create ride');
    }
  }

  // Motorcycles Endpoints
  static Future<List<MotorcycleModel>> listMotorcycles() async {
    final response = await http.get(
      Uri.parse('$baseUrl/motorcycles'),
      headers: _headers,
    );

    if (response.statusCode == 200) {
      final List data = json.decode(response.body);
      return data.map((json) => MotorcycleModel.fromJson(json)).toList();
    } else {
      throw Exception('Failed to load motorcycles');
    }
  }

  static Future<MotorcycleModel> createMotorcycle(Map<String, dynamic> payload) async {
    final response = await http.post(
      Uri.parse('$baseUrl/motorcycles'),
      headers: _headers,
      body: json.encode(payload),
    );

    if (response.statusCode == 201 || response.statusCode == 200) {
      return MotorcycleModel.fromJson(json.decode(response.body));
    } else {
      throw Exception('Failed to add motorcycle');
    }
  }

  // Emergency Contacts Endpoints
  static Future<List<EmergencyContactModel>> listEmergencyContacts() async {
    final response = await http.get(
      Uri.parse('$baseUrl/emergency-contacts'),
      headers: _headers,
    );

    if (response.statusCode == 200) {
      final List data = json.decode(response.body);
      return data.map((json) => EmergencyContactModel.fromJson(json)).toList();
    } else {
      throw Exception('Failed to load emergency contacts');
    }
  }

  static Future<EmergencyContactModel> createEmergencyContact(Map<String, dynamic> payload) async {
    final response = await http.post(
      Uri.parse('$baseUrl/emergency-contacts'),
      headers: _headers,
      body: json.encode(payload),
    );

    if (response.statusCode == 201 || response.statusCode == 200) {
      return EmergencyContactModel.fromJson(json.decode(response.body));
    } else {
      throw Exception('Failed to add emergency contact');
    }
  }

  // Geocoding Search Endpoint
  static Future<List<dynamic>> searchGeocoding(String query) async {
    final response = await http.get(
      Uri.parse('$baseUrl/geocoding/search?q=${Uri.encodeComponent(query)}'),
      headers: _headers,
    );

    if (response.statusCode == 200) {
      final data = json.decode(response.body);
      return data['results'] ?? [];
    } else {
      return [];
    }
  }

  // Routing Calculation Endpoint
  static Future<Map<String, dynamic>> calculateRoute(List<Map<String, double>> waypoints) async {
    final response = await http.post(
      Uri.parse('$baseUrl/routing/calculate-route'),
      headers: _headers,
      body: json.encode({
        'waypoints': waypoints,
        'vehicle_profile': 'motorcycle',
      }),
    );

    if (response.statusCode == 200) {
      return json.decode(response.body);
    } else {
      throw Exception('Failed to calculate route');
    }
  }
}
