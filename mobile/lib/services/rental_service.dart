import 'dart:convert';
import 'dart:math';
import '../core/network/api_client.dart';

String rentalMoney(num amount) =>
    '₹${amount.toStringAsFixed(amount % 1 == 0 ? 0 : 2)}';

class RentalListing {
  final Map<String, dynamic> data;
  RentalListing(this.data);
  String get id => data['id'].toString();
  String get title =>
      (data['bikeTitle'] ?? '${data['make'] ?? ''} ${data['model'] ?? ''}')
          .toString()
          .trim();
  String get status => data['status']?.toString() ?? '';
  Map<String, double> get rates => {
        for (final entry in {
          'HOURLY': 'hourlyPrice',
          'DAILY': 'dailyPrice',
          'MONTHLY': 'monthlyPrice'
        }.entries)
          if (double.tryParse('${data[entry.value]}') case final double price
              when price > 0)
            entry.key: price,
      };
}

class RentalPage {
  final List<RentalListing> listings;
  final int totalPages;
  RentalPage(this.listings, this.totalPages);
}

class RentalService {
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
  String? _fingerprint, _key;
  Future<Map<String, dynamic>> submit(
      {required String listingId,
      required DateTime start,
      required DateTime end,
      required String pricingUnit}) async {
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
