import 'dart:convert';
import 'dart:math';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../core/errors/exceptions.dart';
import '../core/network/api_client.dart';
import '../core/storage/secure_storage.dart';

String rentalMoney(num amount) =>
    '₹${amount.toStringAsFixed(amount % 1 == 0 ? 0 : 2)}';

final _listingEdgeSpace =
    RegExp(r'^\p{White_Space}+|\p{White_Space}+$', unicode: true);

bool _hasBikeIdentity(Object? value) {
  if (value is! String) return false;
  final length = value.replaceAll(_listingEdgeSpace, '').runes.length;
  return length > 0 && length <= 100;
}

class RentalListing {
  final Map<String, dynamic> data;
  RentalListing(this.data);
  String get id => data['id'].toString();
  String get title =>
      (data['bikeTitle'] ?? '${data['make'] ?? ''} ${data['model'] ?? ''}')
          .toString()
          .trim();
  String get status => data['status']?.toString() ?? '';
  late final Map<String, double> rates = _readRates();
  bool get canBook {
    final year = data['year'];
    final lat = data['latitude'];
    final lon = data['longitude'];
    final cc = data['displacementCc'];
    return status == 'ACTIVE' &&
        data['hasRentalPermission'] != false &&
        _hasBikeIdentity(data['make']) &&
        _hasBikeIdentity(data['model']) &&
        (cc == null || (cc is int && cc >= 1 && cc <= 10000)) &&
        year is int &&
        year >= 1885 &&
        year <= DateTime.now().toUtc().year + 1 &&
        lat is num &&
        lat.isFinite &&
        lat.abs() <= 90 &&
        lon is num &&
        lon.isFinite &&
        lon.abs() <= 180 &&
        rates.isNotEmpty;
  }

  Map<String, double> _readRates() {
    final available = <String, double>{};
    for (final entry in const {
      'HOURLY': 'hourlyPrice',
      'DAILY': 'dailyPrice',
      'MONTHLY': 'monthlyPrice'
    }.entries) {
      final value = data[entry.value];
      if (value == null) continue;
      final rate = double.tryParse(value.toString());
      // An invalid offered tier makes the listing ineligible for publication.
      if (rate == null ||
          !rate.isFinite ||
          rate < .01 ||
          rate > 99999999.99 ||
          rate != double.parse(rate.toStringAsFixed(2))) {
        return const {};
      }
      available[entry.key] = rate;
    }
    return Map.unmodifiable(available);
  }
}

class RentalPage {
  final List<RentalListing> listings;
  final int totalPages;
  RentalPage(this.listings, this.totalPages);
}

class RentalService {
  static const pickupLeadTime = Duration(minutes: 15);

  static String? periodError(DateTime? start, DateTime? end, DateTime now) {
    if (start != null && start.isBefore(now.add(pickupLeadTime))) {
      return 'Choose a pickup at least ${pickupLeadTime.inMinutes} minutes from now.';
    }
    if (start != null && end != null && !end.isAfter(start)) {
      return 'Return time must be after pickup.';
    }
    return null;
  }

  static Future<RentalPage> nearby(
      {required double latitude,
      required double longitude,
      int page = 0,
      int radius = 25000,
      String pricing = 'ALL'}) async {
    final query = Uri(queryParameters: {
      'lat': '$latitude',
      'lon': '$longitude',
      'radius': '$radius',
      'page': '$page',
      'limit': '20',
      'pricing': pricing,
      'sort': 'distance',
      'paginate': 'true'
    }).query;
    final data = await ApiClient.get('/rent/bikes/nearby?$query');
    return RentalPage(
        (data['data'] as List)
            .map((e) => RentalListing(Map<String, dynamic>.from(e)))
            .where((listing) =>
                listing.canBook &&
                (pricing == 'ALL' || listing.rates.containsKey(pricing)))
            .toList(),
        (data['total_pages'] as num).toInt());
  }

  static Future<RentalListing> detail(String id) async =>
      RentalListing(Map<String, dynamic>.from(
          await ApiClient.get('/rent/bikes/${Uri.encodeComponent(id)}')));
  static Future<List<Map<String, dynamic>>> bookings() async =>
      (await ApiClient.get('/rent/bookings/me') as List)
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
  static Future<Map<String, dynamic>> booking(String id) async =>
      Map<String, dynamic>.from(
          await ApiClient.get('/rent/bookings/${Uri.encodeComponent(id)}'));
  static Future<void> cancel(String id) async => ApiClient.patch(
      '/rent/bookings/${Uri.encodeComponent(id)}/status?status=CANCELLED');

  static int billableUnits(String unit, DateTime start, DateTime end) {
    final microseconds = end.toUtc().difference(start.toUtc()).inMicroseconds;
    if (microseconds <= 0) {
      throw ArgumentError('Return time must be after pickup.');
    }
    final duration = switch (unit) {
      'HOURLY' => const Duration(hours: 1),
      'DAILY' => const Duration(days: 1),
      'MONTHLY' => const Duration(days: 30),
      _ => throw ArgumentError('Unsupported pricing unit.'),
    };
    return (microseconds / duration.inMicroseconds).ceil();
  }
}

class PendingRentalRequest {
  final String key;
  final String listingId;
  final DateTime start, end;
  final String pricingUnit;
  final String? renterName;

  PendingRentalRequest(this.key, this.listingId, this.start, this.end,
      this.pricingUnit, this.renterName);

  Map<String, String> get body => {
        'listingId': listingId,
        'startTime': start.toUtc().toIso8601String(),
        'endTime': end.toUtc().toIso8601String(),
        'pricingUnit': pricingUnit,
        if (renterName != null) 'renterName': renterName!,
      };

  bool matches(String listing, DateTime pickup, DateTime dropoff, String unit,
          String? name) =>
      listingId == listing &&
      start.isAtSameMomentAs(pickup) &&
      end.isAtSameMomentAs(dropoff) &&
      pricingUnit == unit &&
      renterName == name;
}

class RentalBookingRequest {
  RentalBookingRequest({this.now = DateTime.now});
  final DateTime Function() now;
  static const _storage = FlutterSecureStorage();
  static final _keyFormat = RegExp(r'^[A-Za-z0-9_-]{32}$');
  static final _sending = <String>{};
  PendingRentalRequest? pending;
  String? _account;

  Future<String?> _storageKey(String listing) async {
    final token = await SecureStorage.getAccessToken();
    final parts = token?.split('.');
    if (parts == null || parts.length != 3) return null;
    try {
      final claims = jsonDecode(
          utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))));
      if (claims is! Map || claims['sub'] is! String || claims['sub'].isEmpty) {
        return null;
      }
      // The subject partitions local drafts. The API authenticates every submission.
      final account = jsonEncode([ApiClient.baseUrl, claims['sub']]);
      if (_account != null && _account != account) {
        pending = null;
        throw UnauthorizedException(
            'Reopen this motorcycle for the current account.');
      }
      _account = account;
      final scope = jsonEncode([ApiClient.baseUrl, claims['sub'], listing]);
      return 'rental_retry_${base64UrlEncode(utf8.encode(scope))}';
    } on FormatException {
      return null;
    }
  }

  Future<PendingRentalRequest?> _read(String name, String listing) async {
    final saved = await _storage.read(key: name);
    if (saved == null) return null;
    try {
      final data = jsonDecode(saved);
      if (data is Map &&
          data['key'] is String &&
          _keyFormat.hasMatch(data['key']) &&
          data['listingId'] == listing &&
          data['startTime'] is String &&
          data['endTime'] is String &&
          (data['renterName'] == null || data['renterName'] is String) &&
          const {'HOURLY', 'DAILY', 'MONTHLY'}.contains(data['pricingUnit'])) {
        final start = DateTime.tryParse(data['startTime']);
        final end = DateTime.tryParse(data['endTime']);
        if (start != null &&
            end != null &&
            start.isUtc &&
            end.isUtc &&
            end.isAfter(start) &&
            start.toIso8601String() == data['startTime'] &&
            end.toIso8601String() == data['endTime']) {
          return PendingRentalRequest(data['key'], listing, start, end,
              data['pricingUnit'], data['renterName']);
        }
      }
    } on FormatException {
      // Invalid local JSON cannot identify a recoverable request.
    }
    await _storage.delete(key: name);
    return null;
  }

  void _checkSession(int generation, String backend) {
    if (generation != SecureStorage.sessionGeneration ||
        backend != ApiClient.baseUrl) {
      pending = null;
      throw UnauthorizedException(
          'Reopen this motorcycle for the current account.');
    }
  }

  Future<PendingRentalRequest?> restore(String listing) async {
    final generation = SecureStorage.sessionGeneration;
    final backend = ApiClient.baseUrl;
    final name = await _storageKey(listing);
    final saved = name == null ? null : await _read(name, listing);
    _checkSession(generation, backend);
    return pending = saved;
  }

  Future<Map<String, dynamic>> submit(
      {required String listingId,
      required DateTime start,
      required DateTime end,
      required String pricingUnit,
      String? renterName,
      String? retryKey}) async {
    final generation = SecureStorage.sessionGeneration;
    final backend = ApiClient.baseUrl;
    final name = await _storageKey(listingId);
    if (name == null) {
      throw UnauthorizedException('Sign in before requesting a rental.');
    }
    if (!_sending.add(name)) {
      throw const FormatException(
          'A request for this motorcycle is already being sent.');
    }
    try {
      final saved = pending = await _read(name, listingId);
      final replay = saved != null &&
          saved.matches(listingId, start, end, pricingUnit, renterName);
      if (retryKey != null && (!replay || saved.key != retryKey)) {
        throw const FormatException(
            'This request has already been handled. Check My bookings.');
      }
      late final PendingRentalRequest attempt;
      if (replay) {
        attempt = saved;
      } else {
        final error = RentalService.periodError(start, end, now());
        if (error != null) throw FormatException(error);
        RentalService.billableUnits(pricingUnit, start, end);
        final random = Random.secure();
        final key =
            base64UrlEncode(List.generate(24, (_) => random.nextInt(256)));
        attempt = PendingRentalRequest(
            key, listingId, start, end, pricingUnit, renterName);
        // Save before sending so a terminated app can recover a committed booking.
        await _storage.write(
            key: name, value: jsonEncode({'key': key, ...attempt.body}));
        pending = attempt;
      }
      _checkSession(generation, backend);
      late final Map<String, dynamic> result;
      try {
        result = Map<String, dynamic>.from(await ApiClient.post(
            '/rent/bookings',
            body: attempt.body,
            headers: {'Idempotency-Key': attempt.key}));
        if (result['id'] is! String || (result['id'] as String).isEmpty) {
          throw const FormatException('The booking response was incomplete.');
        }
      } on ServerException catch (e) {
        final status = e.statusCode;
        if (status != null &&
            status >= 400 &&
            status < 500 &&
            status != 408 &&
            status != 429) {
          await _storage.delete(key: name);
          pending = null;
        }
        rethrow;
      }
      await _storage.delete(key: name);
      pending = null;
      _checkSession(generation, backend);
      return result;
    } catch (_) {
      _checkSession(generation, backend);
      rethrow;
    } finally {
      _sending.remove(name);
    }
  }
}
