import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;

/// Opt-in credentials for the disposable local stack. No production defaults.
class LocalQaConfig {
  final Uri base;
  final String email, password, ownerEmail, ownerPassword, runId;
  final String rentalListingId, rentalSearch, manifestId;
  LocalQaConfig._(
      this.base,
      this.email,
      this.password,
      this.ownerEmail,
      this.ownerPassword,
      this.runId,
      this.rentalListingId,
      this.rentalSearch,
      this.manifestId);

  factory LocalQaConfig.fromEnvironment() {
    const enabled = bool.fromEnvironment('QA_ALLOW_LOCAL_TESTS');
    const rawBase = String.fromEnvironment('API_BASE_URL');
    const loginFile = String.fromEnvironment('QA_IOS_LOGIN_FILE');
    const rentalId = String.fromEnvironment('QA_RENTAL_LISTING_ID');
    const requestedRun = String.fromEnvironment('QA_RUN_ID');
    const manifestId = String.fromEnvironment('QA_MANIFEST_ID');
    const search =
        String.fromEnvironment('QA_RENTAL_SEARCH', defaultValue: 'Fort Kochi');
    final base = Uri.tryParse(rawBase.replaceAll(RegExp(r'/+$'), ''));
    if (!enabled ||
        base == null ||
        !['127.0.0.1', 'localhost', '::1', '[::1]'].contains(base.host) ||
        base.scheme != 'http' ||
        base.path != '/api/v1' ||
        base.hasQuery ||
        base.hasFragment ||
        base.userInfo.isNotEmpty) {
      throw StateError(
          'Native QA requires QA_ALLOW_LOCAL_TESTS=true and an HTTP loopback API_BASE_URL ending /api/v1. Use the launcher port on an iOS simulator or adb reverse on Android.');
    }
    var logins = <String, String>{};
    if (loginFile.isNotEmpty) {
      if (!Platform.isIOS ||
          !const bool.fromEnvironment('RIDERSYNC_IOS_QA') ||
          !RegExp(r'^ridersync-qa-[a-zA-Z0-9_-]+\.json$').hasMatch(loginFile)) {
        throw StateError('The disposable iOS QA login file is invalid.');
      }
      // Documents survives the simulator's installation of the test bundle.
      final file =
          File('${Directory.systemTemp.parent.path}/Documents/$loginFile');
      try {
        logins = Map<String, String>.from(
            jsonDecode(file.readAsStringSync()) as Map);
      } finally {
        if (file.existsSync()) file.deleteSync();
      }
    }
    final email =
        logins['QA_EMAIL'] ?? const String.fromEnvironment('QA_EMAIL');
    final password =
        logins['QA_PASSWORD'] ?? const String.fromEnvironment('QA_PASSWORD');
    final ownerEmail = logins['QA_OWNER_EMAIL'] ??
        const String.fromEnvironment('QA_OWNER_EMAIL');
    final ownerPassword = logins['QA_OWNER_PASSWORD'] ??
        const String.fromEnvironment('QA_OWNER_PASSWORD');
    if (!email.endsWith('@mobile.test') ||
        !ownerEmail.endsWith('@mobile.test') ||
        email == ownerEmail ||
        password.isEmpty ||
        ownerPassword.isEmpty) {
      throw StateError(
          'Supply distinct disposable QA_EMAIL/QA_OWNER_EMAIL (@mobile.test) and QA_PASSWORD/QA_OWNER_PASSWORD from the local backend manifest.');
    }
    if (rentalId.isEmpty) {
      throw StateError(
          'Full native QA requires QA_RENTAL_LISTING_ID. Run the local backend rental seed or backend_smoke.py and pass its active listing ID.');
    }
    final run = requestedRun.isEmpty
        ? DateTime.now().microsecondsSinceEpoch.toRadixString(36)
        : requestedRun;
    if (!RegExp(r'^[a-zA-Z0-9_-]{1,32}$').hasMatch(run)) {
      throw StateError(
          'QA_RUN_ID must contain 1–32 letters, digits, underscores or hyphens.');
    }
    return LocalQaConfig._(base, email, password, ownerEmail, ownerPassword,
        run, rentalId, search, manifestId);
  }
  String get prefix => 'native-$runId';
  String get testProfileName => "Élodie O'Neill";
}

/// Real HTTP setup/assertions. UI operations never use a mock HTTP client.
class LocalQaBackend {
  final LocalQaConfig config;
  final http.Client _client = http.Client();
  final List<Map<String, Object?>> outcomes = [];
  final Set<String> _rideIds = {}, _eventIds = {}, _bookingIds = {};
  String? _riderToken, _ownerToken, _originalName;
  String? riderId;
  late Map<String, dynamic> rental;
  LocalQaBackend(this.config);

  Future<dynamic> request(String method, String path,
      {Map<String, dynamic>? body,
      bool owner = false,
      bool authenticated = true,
      Set<int> allowed = const {200, 201, 204}}) async {
    if (!path.startsWith('/') || path.startsWith('//')) {
      throw ArgumentError('Only relative API paths are allowed.');
    }
    final clock = Stopwatch()..start();
    final request = http.Request(method, Uri.parse('${config.base}$path'));
    request.headers['Content-Type'] = 'application/json';
    if (authenticated) {
      final token = owner ? _ownerToken : _riderToken;
      if (token == null) throw StateError('QA API session is not initialized.');
      request.headers['Authorization'] = 'Bearer $token';
    }
    if (body != null) request.body = jsonEncode(body);
    final response = await http.Response.fromStream(
            await _client.send(request).timeout(const Duration(seconds: 30)))
        .timeout(const Duration(seconds: 30));
    outcomes.add({
      'method': method,
      'path': path.split('?').first,
      'status': response.statusCode,
      'elapsed_ms': clock.elapsedMilliseconds
    });
    if (!allowed.contains(response.statusCode)) {
      throw StateError(
          'Local QA $method ${path.split('?').first} returned HTTP ${response.statusCode}; inspect isolated service logs.');
    }
    if (response.body.isEmpty) return null;
    return jsonDecode(response.body);
  }

  Future<void> initialize() async {
    final rider = await request('POST', '/auth/login',
        authenticated: false,
        body: {'email': config.email, 'password': config.password});
    _riderToken = rider['access_token'] as String;
    final owner = await request('POST', '/auth/login',
        authenticated: false,
        body: {'email': config.ownerEmail, 'password': config.ownerPassword});
    _ownerToken = owner['access_token'] as String;
    final profile = await request('GET', '/users/me');
    if (profile['email'] != config.email) {
      throw StateError('QA rider identity does not match configured account.');
    }
    riderId = profile['id'].toString();
    _originalName = profile['full_name'] as String?;
    rental = Map<String, dynamic>.from(await request(
        'GET', '/rent/bikes/${Uri.encodeComponent(config.rentalListingId)}'));
    if (rental['status'] != 'ACTIVE' || rental['bikeTitle'] == null) {
      throw StateError(
          'QA rental listing must be active with a bikeTitle for native selection.');
    }
  }

  Future<Map<String, dynamic>> createRide() async {
    final ride = Map<String, dynamic>.from(
        await request('POST', '/rides', owner: true, body: {
      'title': '${config.prefix} ride',
      'description': 'Disposable native integration test ride.',
      'privacy': 'PUBLIC',
      'vehicle_profile': 'motorcycle',
      'scheduled_at':
          DateTime.now().toUtc().add(const Duration(days: 4)).toIso8601String(),
      'start_location_name': 'QA coastal start',
      'end_location_name': 'QA coastal finish',
      'waypoints': [
        {
          'sequence_order': 0,
          'location_name': 'QA coastal start',
          'latitude': 9.9,
          'longitude': 76.2,
          'is_stopover': false
        },
        {
          'sequence_order': 1,
          'location_name': 'QA coastal finish',
          'latitude': 9.91,
          'longitude': 76.21,
          'is_stopover': false
        },
      ],
    }));
    _rideIds.add(ride['id'].toString());
    return ride;
  }

  Future<Map<String, dynamic>> createEvent() async {
    final event = Map<String, dynamic>.from(
        await request('POST', '/events', owner: true, body: {
      'title': '${config.prefix} meetup',
      'description':
          'Disposable meetup for native RSVP and bookmark assertions.',
      'event_type': 'MEETUP',
      'start_at':
          DateTime.now().toUtc().add(const Duration(days: 5)).toIso8601String(),
      'location_name': 'Native QA venue',
      'address': 'Fort Kochi local fixture',
      'latitude': 9.9,
      'longitude': 76.2,
      'visibility': 'PUBLIC',
      'capacity': 5,
      'is_paid': false,
    }));
    _eventIds.add(event['id'].toString());
    return event;
  }

  Future<List<Map<String, dynamic>>> collection(String path) async =>
      (await request('GET', path) as List? ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
  void trackBooking(String id) => _bookingIds.add(id);

  Future<void> cleanup() async {
    if (_riderToken == null) return;
    final errors = <String>[];
    Future<void> attempt(String label, Future<void> Function() action) async {
      try {
        await action();
      } catch (_) {
        errors.add(label);
      }
    }

    for (final id in _bookingIds.toList()) {
      await attempt('booking $id', () async {
        final bookings = await collection('/rent/bookings/me');
        final own = bookings
            .where((b) => b['id'] == id && b['renterUserId'] == riderId);
        if (own.isNotEmpty &&
            ['PENDING', 'CONFIRMED'].contains(own.single['status'])) {
          await request('PATCH', '/rent/bookings/$id/status?status=CANCELLED');
        }
        _bookingIds.remove(id);
      });
    }
    // Exact per-run names ensure that existing garage/contact records are untouched,
    // including when a UI save succeeds just before a test assertion fails.
    await attempt('QA garage records', () async {
      for (final bike in await collection('/users/me/motorcycles')) {
        if (bike['make'] == 'NativeQA' &&
            ['${config.prefix}-bike', '${config.prefix}-bike-edited']
                .contains(bike['model'])) {
          await request('DELETE', '/users/me/motorcycles/${bike['id']}');
        }
      }
    });
    await attempt('QA contact records', () async {
      for (final contact in await collection('/users/me/emergency-contacts')) {
        if (['${config.prefix}-contact', '${config.prefix}-contact-edited']
            .contains(contact['name'])) {
          await request(
              'DELETE', '/users/me/emergency-contacts/${contact['id']}');
        }
      }
    });
    await attempt('profile restoration', () async {
      final profile = await request('GET', '/users/me');
      if (profile['full_name'] == config.testProfileName &&
          _originalName != null) {
        await request('PATCH', '/users/me', body: {'full_name': _originalName});
      }
    });
    for (final id in _eventIds.toList()) {
      await attempt('event $id', () async {
        await request('DELETE', '/events/$id',
            owner: true, allowed: {200, 204, 404});
        _eventIds.remove(id);
      });
    }
    for (final id in _rideIds.toList()) {
      await attempt('ride $id', () async {
        await request('DELETE', '/rides/$id',
            owner: true, allowed: {200, 204, 404});
        _rideIds.remove(id);
      });
    }
    if (errors.isNotEmpty) {
      throw StateError(
          'Native QA cleanup incomplete: ${errors.join(', ')}. Only this run’s records were targeted.');
    }
  }

  void close() => _client.close();
}
