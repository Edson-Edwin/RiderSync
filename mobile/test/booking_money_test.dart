import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/services/rental_service.dart';

void check(bool ok, String reason) {
  if (!ok) throw StateError(reason);
}

void main() {
  test(
      'fractional INR rental quote survives persisted retry and currency stays unknown on historical records',
      () {
    final quote = reviewedRentalQuote(200.09, 3);
    check(
        quote['currency'] == 'INR' &&
            quote['unitPrice'] == '200.09' &&
            quote['totalAmount'] == '600.27',
        'exact reviewed quote');
    final start = DateTime.utc(2030), end = start.add(const Duration(hours: 3));
    final attempt = PendingRentalRequest(
        'original', 'bike', start, end, 'HOURLY', 'Rider', quote);
    check(attempt.body['reviewedQuote'] == quote, 'replay original quote');
    check(recordedRentalMoney(400.50, null) == '400.50 (currency unrecorded)',
        'legacy currency');
    check(eventRecordAmount(40050, 'INR', 400.5) == '₹400.50',
        'event price from paise');
    check(eventRecordAmount(null, null, 10) == '10 (currency unrecorded)',
        'legacy ticket');
  });
  test('accepts the last valid paise and rejects oversized rates and totals',
      () {
    check(reviewedRentalQuote(99999999.99, 1)['totalAmount'] == '99999999.99',
        'maximum');
    for (final pair in [(100000000, 1), (50000000, 2)]) {
      try {
        reviewedRentalQuote(pair.$1, pair.$2);
        throw StateError('over-limit quote accepted');
      } on FormatException {
        /* Requires rider correction before confirmation. */
      }
    }
  });
}
