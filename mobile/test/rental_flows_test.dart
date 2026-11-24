import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:latlong2/latlong.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/core/errors/exceptions.dart';
import 'package:roadsync_mobile/screens/rentals_screen.dart';
import 'package:roadsync_mobile/screens/rental_details_screen.dart';
import 'package:roadsync_mobile/screens/rental_bookings_screen.dart';
import 'package:roadsync_mobile/screens/rental_booking_detail_screen.dart';
import 'package:roadsync_mobile/services/geocoding_service.dart';
import 'package:roadsync_mobile/services/rental_service.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

final listing = {
  'id': 'bike-1',
  'bikeTitle': 'Royal Enfield Classic',
  'make': 'Royal Enfield',
  'model': 'Classic',
  'year': 2024,
  'latitude': 10.0,
  'longitude': 76.0,
  'status': 'ACTIVE',
  'hourlyPrice': 100,
  'dailyPrice': 600,
  'monthlyPrice': 12000,
  'description': 'A comfortable motorcycle for a weekend ride.'
};
final booking = {
  'id': 'booking-1',
  'listingId': 'bike-1',
  'startTime': '2028-05-05T04:30:00Z',
  'endTime': '2028-05-06T04:30:00Z',
  'status': 'PENDING',
  'paymentStatus': 'UNPAID',
  'totalAmount': 600
};

String tokenFor(String sub) =>
    'header.${base64UrlEncode(utf8.encode(jsonEncode({
          'sub': sub
        })))}.signature';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': tokenFor('first-rider')});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() => ApiClient.client.close());
  http.Response ok(Object value) => http.Response(jsonEncode(value), 200,
      headers: {'content-type': 'application/json; charset=utf-8'});
  Future<void> host(WidgetTester tester, Widget child,
      {double scale = 1}) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(MaterialApp(
        theme: AppTheme.lightTheme,
        builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: TextScaler.linear(scale)),
            child: child!),
        home: child));
    await tester.pumpAndSettle();
  }

  Future<void> reveal(WidgetTester tester, Finder finder) async {
    await tester.scrollUntilVisible(finder, 100,
        scrollable: find.byType(Scrollable).first, maxScrolls: 40);
    await tester.pumpAndSettle();
    await tester.ensureVisible(finder);
    await tester.pumpAndSettle();
  }

  Future<void> acceptDateAndTime(WidgetTester tester, Finder button) async {
    await reveal(tester, button);
    await tester.tap(button);
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
  }

  test(
      'rental pickup lead time crosses midnight in Kolkata and includes the exact cutoff',
      () async {
    final now = DateTime.parse('2026-11-19T23:55:00+05:30');
    final pickup = DateTime.parse('2026-11-20T00:10:00+05:30');
    final end = pickup.add(const Duration(hours: 1));
    var submissions = 0;
    ApiClient.client = MockClient((request) async {
      submissions++;
      expect(jsonDecode(request.body)['startTime'], '2026-11-19T18:40:00.000Z');
      return ok(booking);
    });
    final request = RentalBookingRequest(now: () => now);
    Future<Map<String, dynamic>> submit(DateTime from, DateTime until) =>
        request.submit(
            listingId: 'bike-1',
            start: from,
            end: until,
            pricingUnit: 'HOURLY');
    for (final invalid in [
      now.subtract(const Duration(days: 1)),
      now.subtract(const Duration(minutes: 30)),
      now,
      pickup.subtract(const Duration(microseconds: 1)),
    ]) {
      await expectLater(submit(invalid, end), throwsFormatException);
    }
    await expectLater(submit(pickup, pickup), throwsFormatException);
    await expectLater(submit(pickup, now), throwsFormatException);
    expect(submissions, 0);
    await submit(pickup, end);
    expect(submissions, 1);
  });

  test('billing rounds fractional hours, days and thirty-day months up', () {
    final start = DateTime.utc(2028, 1, 1);
    expect(
        RentalService.billableUnits(
            'HOURLY', start, start.add(const Duration(hours: 1))),
        1);
    expect(
        RentalService.billableUnits('HOURLY', start,
            start.add(const Duration(hours: 1, microseconds: 1))),
        2);
    expect(
        RentalService.billableUnits(
            'DAILY', start, start.add(const Duration(hours: 25))),
        2);
    expect(
        RentalService.billableUnits(
            'MONTHLY', start, start.add(const Duration(days: 30))),
        1);
    expect(
        RentalService.billableUnits(
            'MONTHLY', start, start.add(const Duration(days: 31))),
        2);
    expect(() => RentalService.billableUnits('DAILY', start, start),
        throwsArgumentError);
  });

  test('nearby search sends coordinates and parses total pages', () async {
    ApiClient.client = MockClient((request) async {
      expect(request.url.path, '/api/v1/rent/bikes/nearby');
      expect(request.url.queryParameters, containsPair('lat', '8.5'));
      expect(request.url.queryParameters, containsPair('lon', '76.9'));
      expect(request.url.queryParameters, containsPair('paginate', 'true'));
      expect(request.url.queryParameters, containsPair('pricing', 'DAILY'));
      return ok({
        'data': [listing],
        'total': 21,
        'total_pages': 2
      });
    });
    final page = await RentalService.nearby(
        latitude: 8.5, longitude: 76.9, pricing: 'DAILY');
    expect(page.totalPages, 2);
    expect(page.listings.single.rates['DAILY'], 600);
  });

  test('booking retry keeps idempotency key and changed dates create another',
      () async {
    final keys = <String>[];
    final start = DateTime.utc(2028, 1, 1, 10);
    ApiClient.client = MockClient((request) async {
      keys.add(request.headers['Idempotency-Key']!);
      expect(request.method, 'POST');
      expect(jsonDecode(request.body)['startTime'], '2028-01-01T10:00:00.000Z');
      if (keys.length <= 2) throw http.ClientException('lost response');
      return ok(booking);
    });
    final draft = RentalBookingRequest(
        now: () => start.subtract(const Duration(days: 1)));
    Future<Map<String, dynamic>> submit(DateTime end) => draft.submit(
        listingId: 'bike-1', start: start, end: end, pricingUnit: 'DAILY');
    await expectLater(
        submit(start.add(const Duration(days: 1))), throwsException);
    await expectLater(
        submit(start.add(const Duration(days: 1))), throwsException);
    await submit(start.add(const Duration(days: 2)));
    expect(keys[0], keys[1]);
    expect(keys[2], isNot(keys[1]));
  });

  test(
      'ambiguous rental retries survive a screen reopen and account or backend switch',
      () async {
    final start = DateTime.utc(2028, 1, 1);
    final end = start.add(const Duration(days: 1));
    var now = start.subtract(const Duration(days: 1));
    final keys = <String>[];
    var status = 503;
    ApiClient.client = MockClient((request) async {
      keys.add(request.headers['Idempotency-Key']!);
      if (status != 200) {
        return http.Response('{"message":"try again"}', status);
      }
      return ok(booking);
    });
    RentalBookingRequest draft() => RentalBookingRequest(now: () => now);
    Future<Map<String, dynamic>> submit(RentalBookingRequest draft,
            {DateTime? returnTime}) =>
        draft.submit(
            listingId: 'bike-1',
            start: start,
            end: returnTime ?? end,
            pricingUnit: 'DAILY');
    final original = draft();
    await expectLater(submit(original), throwsA(isA<ServerException>()));
    final first = keys.single;
    expect((await draft().restore('bike-1'))?.key, first);
    expect(await draft().restore('other-bike'), isNull);
    await SecureStorage.saveTokens(accessToken: tokenFor('second-rider'));
    expect(await draft().restore('bike-1'), isNull);
    await expectLater(submit(original), throwsA(isA<UnauthorizedException>()));
    await SecureStorage.saveTokens(accessToken: tokenFor('first-rider'));
    ApiClient.setBaseUrl('http://alternate/api/v1');
    expect(await draft().restore('bike-1'), isNull);
    ApiClient.setBaseUrl('http://localhost/api/v1');
    now = start.add(const Duration(minutes: 1));
    await expectLater(
        submit(draft(), returnTime: end.add(const Duration(hours: 1))),
        throwsFormatException);
    expect(keys, [first]);
    status = 200;
    await submit(draft());
    expect(keys, [first, first]);
    expect(await draft().restore('bike-1'), isNull);
    now = start.subtract(const Duration(days: 1));
    status = 409;
    await expectLater(submit(draft()), throwsA(isA<ServerException>()));
    expect(keys.last, isNot(first));
    expect(await draft().restore('bike-1'), isNull);
  });

  test('corrupt retry data is cleared without losing other booking attempts',
      () async {
    const storage = FlutterSecureStorage();
    final start = DateTime.utc(2028, 1, 1);
    final end = start.add(const Duration(days: 1));
    RentalBookingRequest draft() => RentalBookingRequest(
        now: () => start.subtract(const Duration(days: 1)));
    ApiClient.client =
        MockClient((request) async => http.Response('busy', 503));
    for (final bike in ['bike-1', 'bike-2']) {
      await expectLater(
          draft().submit(
              listingId: bike, start: start, end: end, pricingUnit: 'DAILY'),
          throwsA(isA<ServerException>()));
    }
    final entries = await storage.readAll();
    final name = entries.entries
        .singleWhere((e) => e.value.contains('"listingId":"bike-1"'))
        .key;
    for (final damaged in [
      '{',
      '[]',
      '{"key":42}',
      entries[name]!.replaceFirst('2028-01-01', 'invalid')
    ]) {
      await storage.write(key: name, value: damaged);
      expect(await draft().restore('bike-1'), isNull);
      expect(await storage.read(key: name), isNull);
      expect((await draft().restore('bike-2'))?.listingId, 'bike-2');
    }
  });

  test(
      'signing into a different account before the response hides the old booking',
      () async {
    final sent = Completer<void>();
    final response = Completer<http.Response>();
    final start = DateTime.utc(2028, 1, 1);
    final draft = RentalBookingRequest(
        now: () => start.subtract(const Duration(days: 1)));
    ApiClient.client = MockClient((request) async {
      sent.complete();
      return response.future;
    });
    final result = draft.submit(
        listingId: 'bike-1',
        start: start,
        end: start.add(const Duration(days: 1)),
        pricingUnit: 'DAILY');
    await sent.future;
    await SecureStorage.saveTokens(accessToken: tokenFor('second-rider'));
    final check = expectLater(result, throwsA(isA<UnauthorizedException>()));
    response.complete(ok(booking));
    await check;
    expect(draft.pending, isNull);
    expect(await RentalBookingRequest().restore('bike-1'), isNull);
  });

  testWidgets(
      'a reopened listing can recover the original booking after pickup passes',
      (tester) async {
    var now = DateTime(2028, 3, 14, 10);
    final start = now.add(const Duration(hours: 1));
    final end = start.add(const Duration(days: 1));
    final payloads = <String>[];
    final keys = <String>[];
    ApiClient.client = MockClient((request) async {
      if (request.method == 'GET') {
        return ok({...listing, 'status': 'INACTIVE'});
      }
      payloads.add(request.body);
      keys.add(request.headers['Idempotency-Key']!);
      if (keys.length == 1) throw http.ClientException('connection lost');
      return ok({...booking, 'status': 'CONFIRMED'});
    });
    await expectLater(
        RentalBookingRequest(now: () => now).submit(
            listingId: 'bike-1',
            start: start,
            end: end,
            pricingUnit: 'DAILY',
            renterName: 'Asha Nair'),
        throwsException);
    now = start.add(const Duration(hours: 3));
    await host(tester, RentalDetailsScreen(id: 'bike-1', now: () => now));
    await reveal(tester, find.text('Retry original request'));
    await tester.tap(find.text('Retry original request'));
    await tester.pumpAndSettle();
    await reveal(tester, find.text('Status: CONFIRMED'));
    expect(find.textContaining('Await the owner'), findsNothing);
    expect(keys.last, keys.first);
    expect(payloads.last, payloads.first);
    expect(jsonDecode(payloads.last)['renterName'], 'Asha Nair');
    expect(find.text('Retry original request'), findsNothing);
  });

  testWidgets('rental search retries failure and opens motorcycle details',
      (tester) async {
    var failed = false;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/nearby')) {
        if (!failed) {
          failed = true;
          return http.Response('{"message":"Offline"}', 503);
        }
        return ok({
          'data': [listing],
          'total': 1,
          'total_pages': 1
        });
      }
      return ok(listing);
    });
    await host(
        tester,
        RentalsScreen(
            initialPlace: GeocodingResult(
                id: 'place',
                title: 'Trivandrum',
                subtitle: 'Kerala',
                location: const LatLng(8.5, 76.9))));
    await reveal(tester, find.text('Try again'));
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    await reveal(tester, find.text('Royal Enfield Classic'));
    await tester.tap(find.text('Royal Enfield Classic'));
    await tester.pumpAndSettle();
    expect(find.text('Motorcycle details'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'dated search compares identical intervals and carries the cheapest unit and disclosed terms into review',
      (tester) async {
    final now = DateTime.now().toUtc();
    final pickup = DateTime.utc(now.year, now.month, now.day + 30, 4, 30);
    final dropoff = pickup.add(const Duration(days: 2));
    String kolkataTime(DateTime instant) => instant
        .add(const Duration(hours: 5, minutes: 30))
        .toIso8601String()
        .replaceFirst('Z', '+05:30');
    const zone = 'Asia/Kolkata';
    final interval = {
      'startTime': pickup.toIso8601String(),
      'endTime': dropoff.toIso8601String(),
    };
    final rows = [
      for (final id in ['Classic', 'Hunter'])
        {
          ...listing,
          'id': id,
          'bikeTitle': id,
          'includedMileage': '200 km',
          'fuelPolicy': 'Full to full',
          'pickupHours': '08:00–18:00',
          'termsKey': 'terms-1',
          'tripQuote': {
            'currency': 'INR',
            'pricingUnit': 'DAILY',
            'unitPrice': 600,
            'billableUnits': 2,
            'totalAmount': 1200
          }
        }
    ];
    Map? bookingRequest;
    var availabilityChecks = 0;
    ApiClient.client = MockClient((request) async {
      final path = request.url.path;
      if (path == '/api/v1/rent/bikes/nearby' && request.method == 'GET') {
        expect(request.url.queryParameters, containsPair('pricing', 'ALL'));
        for (final entry in interval.entries) {
          expect(request.url.queryParameters,
              containsPair(entry.key, entry.value));
        }
        return ok({'data': rows, 'total': 2, 'total_pages': 1});
      }
      if (path == '/api/v1/rent/bikes/Hunter/availability' &&
          request.method == 'GET') {
        availabilityChecks++;
        expect(request.url.queryParameters, interval);
        return ok({
          'available': true,
          'pickupLocalTime': kolkataTime(pickup),
          'returnLocalTime': kolkataTime(dropoff),
          'pickupTimeZone': zone,
        });
      }
      if (path == '/api/v1/rent/bookings' && request.method == 'POST') {
        bookingRequest = jsonDecode(request.body);
        return ok({
          ...booking,
          ...interval,
          'listingId': 'Hunter',
          'currency': 'INR',
          'totalAmount': 1200,
        });
      }
      expect(path, '/api/v1/rent/bikes/Hunter');
      expect(request.method, 'GET');
      return ok({
        ...rows.singleWhere((row) => row['id'] == 'Hunter'),
        'pickupSchedule': {
          'timeZone': zone,
          'windows': [
            for (final day in const [
              'MONDAY',
              'TUESDAY',
              'WEDNESDAY',
              'THURSDAY',
              'FRIDAY',
              'SATURDAY',
              'SUNDAY',
            ])
              {'day': day, 'open': '08:00', 'close': '18:00'},
          ],
        },
      });
    });
    await host(
        tester,
        RentalsScreen(
            initialPlace: GeocodingResult(
                id: 'p',
                title: 'Kochi',
                subtitle: '',
                location: const LatLng(10, 76)),
            pickupName: 'Asha',
            suggestedPickup: pickup,
            suggestedReturn: dropoff));
    // The records contain both hourly and daily rates. The search selects daily.
    for (final title in ['Classic', 'Hunter']) {
      final card =
          find.ancestor(of: find.text(title), matching: find.byType(Card));
      await reveal(tester, find.text(title));
      final choice =
          find.descendant(of: card, matching: find.byType(CheckboxListTile));
      await reveal(tester, choice);
      await tester.tap(choice);
      await tester.pumpAndSettle();
    }
    await tester.tap(find.text('Compare 2 rentals'));
    await tester.pumpAndSettle();
    expect(find.text('Compare rentals'), findsOneWidget);
    for (final line in [
      'Trip rental: ₹1200.00 · 2 × ₹600.00 per day',
      'Included distance: 200 km',
      'Fuel policy: Full to full',
      'Pickup hours: 08:00–18:00',
    ]) {
      expect(
          find.descendant(
              of: find.byType(AlertDialog), matching: find.text(line)),
          findsNWidgets(2));
    }
    await tester.tap(find.text('Close'));
    await tester.pumpAndSettle();
    final hunter = find.text('Hunter');
    await tester.scrollUntilVisible(hunter, -100,
        scrollable: find.byType(Scrollable).first);
    await tester.pumpAndSettle();
    await tester.tap(hunter);
    await tester.pumpAndSettle();
    await reveal(tester, find.text('Review booking'));
    await tester.tap(find.text('Review booking'));
    await tester.pumpAndSettle();
    expect(availabilityChecks, 1);
    expect(
        find.textContaining(
            RegExp(r'Venue pickup: .*Asia/Kolkata \(UTC\+05:30\)')),
        findsOneWidget);
    expect(
        find.textContaining(
            RegExp(r'Venue return: .*Asia/Kolkata \(UTC\+05:30\)')),
        findsOneWidget);
    expect(find.text('Rental rate (INR): 600.00 per DAILY'), findsOneWidget);
    expect(find.text('Estimated total (INR): 1200.00'), findsOneWidget);
    await tester.tap(find.text('Send request'));
    await tester.pumpAndSettle();
    expect(bookingRequest?['listingId'], 'Hunter');
    expect(bookingRequest?['pricingUnit'], 'DAILY');
    expect(bookingRequest?['startTime'], pickup.toIso8601String());
    expect(bookingRequest?['endTime'], dropoff.toIso8601String());
    expect(bookingRequest?['reviewedQuote'], {
      'currency': 'INR',
      'unitPrice': '600.00',
      'totalAmount': '1200.00',
      'pricingSelection': 'ALL',
    });
    expect(bookingRequest?['reviewedTermsKey'], 'terms-1');
  });

  testWidgets('booking form fits enlarged text and requires dates',
      (tester) async {
    ApiClient.client = MockClient((request) async => ok(listing));
    await host(tester, const RentalDetailsScreen(id: 'bike-1'), scale: 1.6);
    await reveal(tester, find.text('Review booking'));
    await tester.tap(find.text('Review booking'));
    await tester.pumpAndSettle();
    expect(find.text('Choose a rate, pickup time, and return time.'),
        findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('unavailable bikes do not hide the next page of priced rentals',
      (tester) async {
    ApiClient.client = MockClient((request) async {
      final page = request.url.queryParameters['page'];
      return ok({
        'data': page == '0'
            ? [
                {...listing, 'status': 'INACTIVE', 'bikeTitle': 'Owner draft'},
                {
                  ...listing,
                  'bikeTitle': 'Unpriced bike',
                  'dailyPrice': 0,
                  'monthlyPrice': -1,
                  'hourlyPrice': 'Infinity',
                },
              ]
            : [listing],
        'total_pages': 2,
      });
    });
    await host(
        tester,
        RentalsScreen(
            initialPlace: GeocodingResult(
                id: 'test',
                title: 'Kochi',
                subtitle: 'Kerala',
                location: const LatLng(10, 76))));
    await reveal(tester, find.text('Next'));
    expect(find.text('Owner draft'), findsNothing);
    expect(find.text('Unpriced bike'), findsNothing);
    await tester.tap(find.text('Next'));
    await tester.pumpAndSettle();
    await reveal(tester, find.text('Royal Enfield Classic'));
    expect(find.text('₹600 / day'), findsOneWidget);
  });

  testWidgets('a stale detail link with unusable rates cannot start a booking',
      (tester) async {
    ApiClient.client = MockClient((_) async => ok({
          ...listing,
          'dailyPrice': 'Infinity',
          'monthlyPrice': 0,
          'hourlyPrice': null,
        }));
    await host(tester, const RentalDetailsScreen(id: 'bike-1'));
    expect(find.text('Currently unavailable'), findsOneWidget);
    expect(find.text('Review booking'), findsNothing);
  });

  test('only complete active bikes with supported rupee rates can be booked',
      () {
    final minimum = {
      ...listing,
      'latitude': 0,
      'longitude': 0,
      'dailyPrice': .01,
      'hourlyPrice': null,
      'monthlyPrice': null
    };
    expect(RentalListing(minimum).canBook, isTrue);
    for (final invalid in <Map<String, Object?>>[
      {'make': '  '},
      {'make': '\u0085'},
      {'model': 'x' * 101},
      {'hasRentalPermission': false},
      {'displacementCc': -1},
      {'model': ''},
      {'year': null},
      {'year': 1884},
      {'year': DateTime.now().toUtc().year + 2},
      {'longitude': -181},
      {'latitude': 91},
      {'latitude': null},
      {'hourlyPrice': .001},
      {'monthlyPrice': 100000000},
      {'monthlyPrice': double.nan},
    ]) {
      expect(RentalListing({...minimum, ...invalid}).canBook, isFalse,
          reason: invalid.toString());
    }
  });

  testWidgets('pickup and return pickers produce a reviewed booking request',
      (tester) async {
    Map<String, dynamic>? submitted;
    ApiClient.client = MockClient((request) async {
      if (request.method == 'POST') {
        submitted = Map<String, dynamic>.from(jsonDecode(request.body));
        expect(request.headers['Idempotency-Key'], isNotEmpty);
        return ok(booking);
      }
      return ok({...listing, 'rentalTerms': 'Return with a full tank.'});
    });
    await host(tester, const RentalDetailsScreen(id: 'bike-1'));
    await reveal(tester, find.text('Return with a full tank.'));
    await reveal(tester, find.text('Choose pickup date and time'));
    await tester.tap(find.text('Choose pickup date and time'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Next month'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('15'));
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await reveal(tester, find.text('Choose return date and time'));
    await tester.tap(find.text('Choose return date and time'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('OK'));
    await tester.pumpAndSettle();
    await reveal(tester, find.text('Review booking'));
    await tester.tap(find.text('Review booking'));
    await tester.pumpAndSettle();
    expect(find.text('Enter a pickup name of up to 120 characters.'),
        findsOneWidget);
    expect(submitted, isNull);
    await reveal(tester, find.byType(TextField));
    await tester.enterText(find.byType(TextField), '  Asha Nair  ');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    await reveal(tester, find.text('Review booking'));
    await tester.tap(find.text('Review booking'));
    await tester.pumpAndSettle();
    expect(find.text('Pickup name: Asha Nair'), findsOneWidget);

    expect(find.text('Review booking request'), findsOneWidget);
    await tester.tap(find.text('Send request'));
    await tester.pumpAndSettle();
    expect(submitted!['listingId'], 'bike-1');
    expect(submitted!['renterName'], 'Asha Nair');
    expect(submitted!['pricingUnit'], 'HOURLY');
    expect(
        DateTime.parse(submitted!['endTime'])
            .difference(DateTime.parse(submitted!['startTime'])),
        const Duration(days: 1));
    await reveal(tester, find.text('Booking requested'));
    expect(find.text('Booking requested'), findsOneWidget);
    expect(find.text('Review booking'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'a stale review keeps the rate and return while the renter corrects pickup',
      (tester) async {
    var now = DateTime(2026, 11, 19, 23, 55);
    Map<String, dynamic>? submitted;
    ApiClient.client = MockClient((request) async {
      if (request.method == 'POST') {
        submitted = jsonDecode(request.body);
        return ok(booking);
      }
      return ok(listing);
    });
    await host(
        tester,
        RentalDetailsScreen(
            id: 'bike-1', pickupName: 'Asha Nair', now: () => now));
    await reveal(tester, find.text('₹600 / day'));
    await tester.tap(find.text('₹600 / day'));
    await acceptDateAndTime(tester, find.text('Choose pickup date and time'));
    await acceptDateAndTime(tester, find.text('Choose return date and time'));
    await reveal(tester, find.text('Review booking'));
    await tester.tap(find.text('Review booking'));
    await tester.pumpAndSettle();
    expect(find.text('Review booking request'), findsOneWidget);
    now = now.add(const Duration(minutes: 46));
    await tester.tap(find.text('Send request'));
    await tester.pumpAndSettle();
    expect(submitted, isNull);
    expect(find.text('Choose a pickup at least 15 minutes from now.'),
        findsOneWidget);
    expect(find.text('Pickup: 20 Nov · 00:55'), findsOneWidget);
    expect(find.text('Return: 21 Nov · 00:55'), findsOneWidget);
    await tester.tap(find.text('Review booking'));
    await tester.pumpAndSettle();
    expect(find.text('Review booking request'), findsNothing);
    await acceptDateAndTime(tester, find.text('Pickup: 20 Nov · 00:55'));
    await reveal(tester, find.text('Review booking'));
    await tester.tap(find.text('Review booking'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send request'));
    await tester.pumpAndSettle();
    expect(submitted?['pricingUnit'], 'DAILY');
    expect(DateTime.parse(submitted!['endTime']).toLocal(),
        DateTime(2026, 11, 21, 0, 55));
    expect(DateTime.parse(submitted!['startTime']).toLocal(),
        DateTime(2026, 11, 20, 1, 41));
  });

  testWidgets(
      'an exact availability check blocks a known conflict and a retry can free the interval',
      (tester) async {
    final now = DateTime.utc(2031, 1, 10, 6);
    var checks = 0;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/availability')) {
        expect(request.method, 'GET');
        checks++;
        return ok({'available': checks > 1});
      }
      expect(request.method, 'GET');
      return ok(listing);
    });
    await host(
        tester,
        RentalDetailsScreen(
            id: 'bike-1',
            now: () => now,
            suggestedPickup: now.add(const Duration(days: 1)),
            suggestedReturn: now.add(const Duration(days: 2))));
    final check = find.text('Check availability');
    await reveal(tester, check);
    await tester.tap(check);
    await tester.pumpAndSettle();
    expect(find.textContaining('Unavailable for these times'), findsOneWidget);
    final review = find.widgetWithText(FilledButton, 'Review booking');
    expect(tester.widget<FilledButton>(review).onPressed, isNull);
    await tester.tap(find.text('Recheck availability'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Available for these times at the last check'),
        findsOneWidget);
    expect(tester.widget<FilledButton>(review).onPressed, isNotNull);
    expect(checks, 2);
  });

  testWidgets('inactive listings cannot be booked', (tester) async {
    ApiClient.client =
        MockClient((request) async => ok({...listing, 'status': 'INACTIVE'}));
    await host(tester, const RentalDetailsScreen(id: 'bike-1'));
    expect(find.text('Currently unavailable'), findsOneWidget);
    expect(find.text('Review booking'), findsNothing);
  });

  testWidgets(
      'opens the selected booking for pickup, then reopens its cancelled receipt',
      (tester) async {
    var cancelled = false;
    final opened = <String>[];
    final booked = {
      ...booking,
      'bikeTitle': 'Himalayan',
      'agencyName': 'Ghat Rentals',
      'pickupAddress': '14 Fort Road',
      'renterName': 'Asha Nair'
    };
    ApiClient.client = MockClient((request) async {
      final path = request.url.path;
      if (path.endsWith('/bookings/me')) {
        return ok([
          {...booked, 'id': 'other-booking', 'bikeTitle': 'Classic 350'},
          {...booked, if (cancelled) 'status': 'CANCELLED'}
        ]);
      }
      if (request.method == 'PATCH') {
        expect(path, '/api/v1/rent/bookings/booking-1/status');
        cancelled = true;
        return http.Response('', 200);
      }
      expect(path, '/api/v1/rent/bookings/booking-1');
      opened.add(path);
      return ok({
        ...booked,
        'status': cancelled ? 'CANCELLED' : 'PENDING',
        'canCancel': !cancelled,
        'pickupContact': '+91 98765 43210',
        'pickupInstructions': 'Meet at the blue shutter.',
        'rentalTerms': 'Return with a full tank.',
        'statusHistory': [
          {'status': 'PENDING', 'changedAt': '2028-04-15T12:00:00Z'},
          if (cancelled)
            {'status': 'CANCELLED', 'changedAt': '2028-04-16T12:00:00Z'},
        ]
      });
    });
    await host(tester, const RentalBookingsScreen());
    final card =
        find.ancestor(of: find.text('Himalayan'), matching: find.byType(Card));
    final details =
        find.descendant(of: card, matching: find.text('View booking details'));
    await reveal(tester, details);
    await tester.tap(details);
    await tester.pumpAndSettle();
    expect(find.text('Booking reference: booking-1'), findsOneWidget);
    await reveal(tester, find.text('Meet at the blue shutter.'));
    await reveal(tester, find.text('Call pickup contact'));
    await reveal(tester, find.text('Return with a full tank.'));
    await reveal(tester, find.text('Cancel booking'));
    await tester.tap(find.text('Cancel booking'));
    await tester.pumpAndSettle();
    expect(cancelled, isFalse);
    await tester.tap(find.widgetWithText(FilledButton, 'Cancel booking'));
    await tester.pumpAndSettle();
    expect(cancelled, isTrue);
    await reveal(tester, find.textContaining('CANCELLED ·'));
    expect(find.text('Cancel booking'), findsNothing);
    await tester.pageBack();
    await tester.pumpAndSettle();
    await reveal(tester, details);
    await tester.tap(details);
    await tester.pumpAndSettle();
    expect(find.text('CANCELLED'), findsOneWidget);
    expect(opened.length, 3);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'a legacy receipt reports missing terms, contact and transition time honestly',
      (tester) async {
    ApiClient.client = MockClient((request) async => ok({
          ...booking,
          'status': 'CONFIRMED',
          'historicalDetailsAvailable': false,
          'canCancel': false,
          'statusHistory': [
            {'status': 'CONFIRMED', 'changedAt': null}
          ]
        }));
    await host(tester, const RentalBookingDetailScreen(id: 'booking-1'));
    await reveal(tester, find.text('Pickup contact not recorded.'));
    await reveal(
        tester,
        find.text(
            'Open Support on the RiderSync website and include booking reference booking-1.'));
    expect(find.text('Call pickup contact'), findsNothing);
    await reveal(tester, find.text('Rental terms not recorded.'));
    await reveal(tester, find.text('CONFIRMED · Time not recorded'));
    expect(find.text('Cancel booking'), findsNothing);
  });

  testWidgets('renter cancellation requires confirmation and refreshes status',
      (tester) async {
    var cancelled = false;
    ApiClient.client = MockClient((request) async {
      if (request.method == 'PATCH') {
        expect(request.url.path, '/api/v1/rent/bookings/booking-1/status');
        expect(request.url.queryParameters['status'], 'CANCELLED');
        cancelled = true;
        return http.Response('', 200);
      }
      return ok([
        {...booking, if (cancelled) 'status': 'CANCELLED'}
      ]);
    });
    await host(tester, const RentalBookingsScreen());
    await reveal(tester, find.text('Cancel booking'));
    await tester.tap(find.text('Cancel booking'));
    await tester.pumpAndSettle();
    expect(cancelled, isFalse);
    await tester.tap(find.widgetWithText(FilledButton, 'Cancel booking'));
    await tester.pumpAndSettle();
    expect(cancelled, isTrue);
    expect(find.text('CANCELLED'), findsOneWidget);
    expect(find.text('Cancel booking'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('active rental bookings cannot be cancelled by renter',
      (tester) async {
    ApiClient.client = MockClient((request) async => ok([
          {...booking, 'status': 'ACTIVE'}
        ]));
    await host(tester, const RentalBookingsScreen());
    expect(find.text('Cancel booking'), findsNothing);
  });
}
