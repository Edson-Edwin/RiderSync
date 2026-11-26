import 'dart:convert';
import 'dart:math';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../core/errors/exceptions.dart';
import '../core/network/api_client.dart';
import '../core/storage/secure_storage.dart';
import '../models/rental_pickup_schedule.dart';

String rentalMoney(num amount) =>
    '₹${amount.toStringAsFixed(amount % 1 == 0 ? 0 : 2)}';

String recordedRentalMoney(Object? amount, Object? currency) {
  if (amount == null) return 'Unavailable';
  final raw = amount.toString();
  if (!RegExp(r'^\d+(?:\.\d{1,2})?$').hasMatch(raw)) return 'Unavailable';
  final parts = raw.split('.');
  final shown =
      parts.first + (parts.length > 1 ? '.${parts.last.padRight(2, '0')}' : '');
  if (currency == 'INR') return '₹$shown';
  if (currency is String && RegExp(r'^[A-Z]{3}$').hasMatch(currency))
    return '$currency $shown';
  return '$shown (currency unrecorded)';
}

String eventRecordAmount(Object? minor, Object? currency, Object? legacy) {
  if (minor is int && minor >= 0 && currency == 'INR') {
    return recordedRentalMoney(_rupees(BigInt.from(minor)), currency);
  }
  return recordedRentalMoney(legacy, null);
}

String _rupees(BigInt paise) =>
    '${paise ~/ BigInt.from(100)}.${(paise % BigInt.from(100)).toString().padLeft(2, '0')}';
Map<String, String> reviewedRentalQuote(num price, int units) {
  final parts = price.toString().split('.');
  if (units <= 0 ||
      !RegExp(r'^\d+(?:\.\d{1,2})?$').hasMatch(price.toString()) ||
      price <= 0) {
    throw const FormatException('A current INR rental quote is required.');
  }
  final minor = BigInt.parse(parts.first) * BigInt.from(100) +
      BigInt.parse((parts.length == 1 ? '' : parts.last).padRight(2, '0'));
  final total = minor * BigInt.from(units);
  final limit = BigInt.from(9999999999);
  if (minor > limit || total > limit) {
    throw const FormatException(
        'The rental quote exceeds ₹9,99,99,999.99. Check the rate or shorten the rental.');
  }
  return {
    'currency': 'INR',
    'unitPrice': _rupees(minor),
    'totalAmount': _rupees(total)
  };
}

final _listingEdgeSpace =
    RegExp(r'^\p{White_Space}+|\p{White_Space}+$', unicode: true);

bool _hasBikeIdentity(Object? value) {
  if (value is! String) return false;
  final length = value.replaceAll(_listingEdgeSpace, '').runes.length;
  return length > 0 && length <= 100;
}

class RentalTripQuote {
  final String unit;
  final int units;
  final Map<String, String> amounts;
  const RentalTripQuote(this.unit, this.units, this.amounts);

  static RentalTripQuote? cheapest(
      Map<String, double> rates, String pricing, DateTime start, DateTime end) {
    if (!end.isAfter(start)) return null;
    RentalTripQuote? best;
    BigInt? least;
    for (final unit in const ['HOURLY', 'DAILY', 'MONTHLY']) {
      final rate = rates[unit];
      if (rate == null || (pricing != 'ALL' && pricing != unit)) continue;
      final units = RentalService.billableUnits(unit, start, end);
      try {
        final amounts = reviewedRentalQuote(rate, units);
        final minor = BigInt.parse(amounts['totalAmount']!.replaceAll('.', ''));
        if (least == null || minor < least) {
          least = minor;
          best = RentalTripQuote(unit, units, amounts);
        }
      } on FormatException {
        continue;
      } // This tier exceeds the booking amount limit.
    }
    return best;
  }

  static RentalTripQuote checked(
      RentalListing listing, String pricing, DateTime start, DateTime end) {
    final raw = listing.data['tripQuote'];
    final expected = cheapest(listing.rates, pricing, start, end);
    if (raw is Map &&
        expected != null &&
        raw['currency'] == 'INR' &&
        raw['pricingUnit'] == expected.unit &&
        raw['billableUnits'] == expected.units) {
      final unit = num.tryParse(raw['unitPrice'].toString());
      final total = num.tryParse(raw['totalAmount'].toString());
      if (unit != null &&
          total != null &&
          reviewedRentalQuote(unit, 1)['unitPrice'] ==
              expected.amounts['unitPrice'] &&
          reviewedRentalQuote(total, 1)['totalAmount'] ==
              expected.amounts['totalAmount']) return expected;
    }
    throw const FormatException(
        'The trip quote changed or is incomplete. Search again.');
  }

  String get total => '₹${amounts['totalAmount']}';
  String get calculation =>
      '$units × ₹${amounts['unitPrice']} per ${switch (unit) {
        'DAILY' => 'day',
        'MONTHLY' => '30 days',
        _ => 'hour'
      }}';
}

class RentalListing {
  final Map<String, dynamic> data;
  RentalListing(this.data);
  RentalTripQuote? _tripQuote;
  RentalTripQuote? get tripQuote => _tripQuote;
  Map<String, String> get terms => {
        for (final entry in const {
          'includedMileage': 'Included distance',
          'fuelPolicy': 'Fuel policy',
          'pickupHours': 'Pickup hours'
        }.entries)
          entry.value: data[entry.key] is String &&
                  (data[entry.key] as String).trim().isNotEmpty
              ? (data[entry.key] as String).trim()
              : 'Not specified',
        'Deposit': 'Amount not specified',
        'Cancellation': 'Policy not specified',
      };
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
    return (data['currency'] == null || data['currency'] == 'INR') &&
        status == 'ACTIVE' &&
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

typedef RentalAvailability = ({
  bool available,
  String? venueZone,
  String? pickupLocalTime,
  String? returnLocalTime,
});

class RentalService {
  static const pickupLeadTime = Duration(minutes: 15);

  static Future<RentalPickupSchedule?> pickupSchedule(String listingId) async =>
      RentalPickupSchedule.fromResponse(await ApiClient.get(
          '/rent/bikes/${Uri.encodeComponent(listingId)}/pickup-schedule',
          requiresAuth: false));

  static Future<bool> availableFor(
          String listingId, DateTime pickup, DateTime dropoff) async =>
      (await checkAvailability(listingId, pickup, dropoff)).available;

  static Future<RentalAvailability> checkAvailability(
      String listingId, DateTime pickup, DateTime dropoff) async {
    final query = Uri(queryParameters: {
      'startTime': pickup.toUtc().toIso8601String(),
      'endTime': dropoff.toUtc().toIso8601String(),
    }).query;
    final result = await ApiClient.get(
        '/rent/bikes/${Uri.encodeComponent(listingId)}/availability?$query',
        requiresAuth: false);
    if (result is! Map || result['available'] is! bool) {
      throw const FormatException('Availability response was incomplete.');
    }
    return (
      available: result['available'] as bool,
      venueZone: result['pickupTimeZone'] is String
          ? result['pickupTimeZone'] as String
          : null,
      pickupLocalTime: result['pickupLocalTime'] is String
          ? result['pickupLocalTime'] as String
          : null,
      returnLocalTime: result['returnLocalTime'] is String
          ? result['returnLocalTime'] as String
          : null,
    );
  }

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
      String pricing = 'ALL',
      String sort = 'distance',
      DateTime? start,
      DateTime? end}) async {
    if ((start == null) != (end == null))
      throw const FormatException('Choose both pickup and return times.');
    if (start != null && end != null && !end.isAfter(start))
      throw const FormatException('Return time must be after pickup.');
    final query = Uri(queryParameters: {
      'lat': '$latitude',
      'lon': '$longitude',
      'radius': '$radius',
      'page': '$page',
      'limit': '20',
      'pricing': pricing,
      'sort': sort,
      if (start != null) 'startTime': start.toUtc().toIso8601String(),
      if (end != null) 'endTime': end.toUtc().toIso8601String(),
      'paginate': 'true'
    }).query;
    final data =
        await ApiClient.get('/rent/bikes/nearby?$query', requiresAuth: false);
    return RentalPage(
        (data['data'] as List)
            .map((e) => RentalListing(Map<String, dynamic>.from(e)))
            .where((listing) =>
                listing.canBook &&
                (pricing == 'ALL' || listing.rates.containsKey(pricing)))
            .map((listing) {
          if (start != null && end != null)
            listing._tripQuote =
                RentalTripQuote.checked(listing, pricing, start, end);
          return listing;
        }).toList(),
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
    return 1 + (microseconds - 1) ~/ duration.inMicroseconds;
  }
}

class PendingRentalRequest {
  final String key;
  final String listingId;
  final DateTime start, end;
  final String pricingUnit;
  final String? renterName, reviewedTermsKey;
  final Map<String, String>? reviewedQuote;

  PendingRentalRequest(this.key, this.listingId, this.start, this.end,
      this.pricingUnit, this.renterName,
      [this.reviewedQuote, this.reviewedTermsKey]);

  Map<String, dynamic> get body => {
        'listingId': listingId,
        'startTime': start.toUtc().toIso8601String(),
        'endTime': end.toUtc().toIso8601String(),
        'pricingUnit': pricingUnit,
        if (renterName != null) 'renterName': renterName!,
        if (reviewedQuote != null) 'reviewedQuote': reviewedQuote!,
        if (reviewedTermsKey != null) 'reviewedTermsKey': reviewedTermsKey,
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
          (data['reviewedTermsKey'] == null ||
              data['reviewedTermsKey'] is String) &&
          (data['reviewedQuote'] == null ||
              (data['reviewedQuote'] is Map &&
                  (data['reviewedQuote'] as Map)
                      .entries
                      .every((e) => e.key is String && e.value is String))) &&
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
          return PendingRentalRequest(
              data['key'],
              listing,
              start,
              end,
              data['pricingUnit'],
              data['renterName'],
              data['reviewedQuote'] == null
                  ? null
                  : Map<String, String>.from(data['reviewedQuote']),
              data['reviewedTermsKey']);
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
      String? retryKey,
      Map<String, String>? reviewedQuote,
      String? reviewedTermsKey}) async {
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
          saved.matches(listingId, start, end, pricingUnit, renterName) &&
          (retryKey != null ||
              (saved.reviewedTermsKey == reviewedTermsKey &&
                  saved.reviewedQuote?['pricingSelection'] ==
                      reviewedQuote?['pricingSelection'] &&
                  saved.reviewedQuote?['currency'] ==
                      reviewedQuote?['currency'] &&
                  saved.reviewedQuote?['totalAmount'] ==
                      reviewedQuote?['totalAmount'] &&
                  saved.reviewedQuote?['unitPrice'] ==
                      reviewedQuote?['unitPrice']));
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
        attempt = PendingRentalRequest(key, listingId, start, end, pricingUnit,
            renterName, reviewedQuote, reviewedTermsKey);
        // Save before sending so a terminated app can recover a committed booking.
        await SecureStorage.writePrivateDraft(
            name, jsonEncode({'key': key, ...attempt.body}), generation);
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
