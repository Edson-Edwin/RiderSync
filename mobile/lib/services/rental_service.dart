import 'dart:convert';
import 'dart:math';
import '../core/network/api_client.dart';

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

/// Reuses the request key when retrying an unchanged booking after a lost response.
/// A changed period or rate creates a fresh key. Keep this object for the form's lifetime.
class RentalBookingRequest {
  RentalBookingRequest({this.now = DateTime.now});
  final DateTime Function() now;
  String? _fingerprint, _key;
  Future<Map<String, dynamic>> submit(
      {required String listingId,
      required DateTime start,
      required DateTime end,
      required String pricingUnit}) async {
    final error = RentalService.periodError(start, end, now());
    if (error != null) throw FormatException(error);
    RentalService.billableUnits(pricingUnit, start, end);
    final body = {
      'listingId': listingId,
      'startTime': start.toUtc().toIso8601String(),
      'endTime': end.toUtc().toIso8601String(),
      'pricingUnit': pricingUnit
    };
    final fingerprint = jsonEncode(body);
    if (_fingerprint != fingerprint) {
      _fingerprint = fingerprint;
      final random = Random.secure();
      _key =
          List.generate(32, (_) => random.nextInt(16).toRadixString(16)).join();
    }
    return Map<String, dynamic>.from(await ApiClient.post('/rent/bookings',
        body: body, headers: {'Idempotency-Key': _key!}));
  }
}
