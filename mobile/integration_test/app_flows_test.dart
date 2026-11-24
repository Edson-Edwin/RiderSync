import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:integration_test/common.dart' show Failure;
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/main.dart';
import 'support/local_qa_backend.dart';
import 'support/native_steps.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  late LocalQaConfig config;
  late LocalQaBackend backend;
  final checkpoints = <Map<String, Object?>>[];
  var initialized = false;

  setUpAll(() async {
    config = LocalQaConfig.fromEnvironment();
    backend = LocalQaBackend(config);
    await backend.initialize();
    initialized = true;
    ApiClient.setBaseUrl(config.base.toString());
    binding.reportData ??= {};
    binding.reportData!['qa'] = {
      'run_id': config.runId,
      'manifest_id': config.manifestId,
      'checkpoints': checkpoints,
      'service_outcomes': backend.outcomes
    };
  });
  tearDown(() async {
    if (initialized) await backend.cleanup();
  });
  tearDownAll(() async {
    if (initialized) {
      try {
        await backend.cleanup();
      } finally {
        binding.reportData ??= {};
        binding.reportData!['native_scenarios'] = binding.results.entries
            .map((entry) => {
                  'description': entry.key,
                  'status': entry.value is Failure ? 'failed' : 'passed',
                  if (entry.value is Failure)
                    'details': (entry.value as Failure).details,
                })
            .toList();
        try {
          await SecureStorage.clearTokens();
        } finally {
          backend.close();
        }
      }
    }
  });

  Future<NativeSteps> openApp(WidgetTester tester, {bool login = true}) async {
    // A new provider scope and empty test-device session make each scenario independent.
    await tester.pumpWidget(const SizedBox.shrink());
    await SecureStorage.clearTokens();
    await tester.pumpWidget(const ProviderScope(child: RiderSyncApp()));
    final steps = NativeSteps(tester, binding, checkpoints);
    await steps.waitFor(steps.field('Email address'));
    if (login) {
      await steps.enter('Email address', config.email);
      await steps.enter('Password', config.password);
      await steps.dismissKeyboard();
      await steps.tap(find.text('Login to RiderSync'));
      await steps.waitFor(find.text('Ride Management'));
    }
    return steps;
  }

  testWidgets('local authentication validates input, signs in, and signs out',
      (tester) async {
    final steps = await openApp(tester, login: false);
    await steps.tap(find.text('Login to RiderSync'));
    expect(find.text('Enter a valid email address'), findsOneWidget);
    expect(find.text('Enter your password'), findsOneWidget);
    await steps.enter('Email address', config.email);
    await steps.enter('Password', config.password);
    await steps.dismissKeyboard();
    await steps.tap(find.text('Login to RiderSync'));
    await steps.waitFor(find.text('Ride Management'));
    await steps.checkpoint('01-authenticated-dashboard');
    await steps.nav('You');
    await steps.tap(find.text('Sign out'));
    await steps.waitFor(find.text('Login to RiderSync'));
    expect(await SecureStorage.getAccessToken(), isNull);
    await steps.checkpoint('01-signed-out');
  }, timeout: const Timeout(Duration(minutes: 4)));

  testWidgets('rider discovers a real ride, joins, and sends persisted chat',
      (tester) async {
    final ride = await backend.createRide();
    final steps = await openApp(tester);
    await steps.reveal(steps.input('Search rides...'));
    await tester.enterText(steps.input('Search rides...'), ride['title']);
    await steps.dismissKeyboard();
    await tester.pump(const Duration(milliseconds: 500));
    await steps.settle();
    // The search and results share an outer Card. Only a Text label can be the
    // ride title; find.text also matches the search EditableText's value.
    await steps.tap(steps.text(ride['title']));
    await steps.waitFor(find.text('Ride details'));
    await steps.tap(find.text('Join this ride'));
    await steps.waitFor(find.text('Live ride map'));
    final membership =
        await backend.request('GET', '/rides/${ride['id']}/membership');
    expect(membership['member'], isTrue);
    await steps.tap(find.text('Riders'), scroll: false);
    await steps.checkpoint('02-ride-membership');
    await steps.tap(find.text('Chat'), scroll: false);
    await steps.waitFor(steps.input('Message your group'));
    final message = '${config.prefix} native chat delivery';
    await tester.enterText(steps.input('Message your group'), message);
    await steps.waitForKeyboard();
    final send = find.byTooltip('Send message').hitTestable();
    await steps.waitFor(send);
    await steps.tap(send, scroll: false);
    await steps.waitFor(steps.text(message));
    final history =
        await backend.request('GET', '/chat/messages?ride_id=${ride['id']}');
    expect(
        (history['messages'] as List).where((m) =>
            m['content'] == message && m['sender_id'] == backend.riderId),
        hasLength(1));
    await steps.checkpoint('02-chat-delivered');
    await steps.back();
  }, timeout: const Timeout(Duration(minutes: 5)));

  testWidgets('rider finds an event and toggles real RSVP and bookmark state',
      (tester) async {
    final event = await backend.createEvent();
    final steps = await openApp(tester);
    await steps.nav('Events');
    await steps.reveal(steps.input('Search events'));
    await tester.enterText(steps.input('Search events'), event['title']);
    await steps.dismissKeyboard();
    await tester.pump(const Duration(milliseconds: 600));
    await steps.settle();
    await steps.tap(steps.text(event['title']));
    await steps.waitFor(find.text('Event details'));
    final saveBookmark = find.text('Save for later');
    final removeBookmark = find.text('Remove bookmark');
    await steps.tap(find.text('Join event'));
    await steps.reveal(find.text('Cancel my RSVP'));
    // The RSVP confirmation temporarily covers the bottom action.
    await steps.reveal(saveBookmark);
    await steps.tap(saveBookmark.hitTestable(), scroll: false);
    await steps.reveal(removeBookmark);
    var detail = await backend.request('GET', '/events/${event['id']}');
    expect(detail['is_joined'], isTrue);
    expect(detail['is_bookmarked'], isTrue);
    await steps.checkpoint('03-event-joined-and-bookmarked');
    await steps.tap(find.text('Cancel my RSVP'));
    await steps.reveal(find.text('Join event'));
    await steps.reveal(removeBookmark);
    await steps.tap(removeBookmark.hitTestable(), scroll: false);
    await steps.reveal(saveBookmark);
    detail = await backend.request('GET', '/events/${event['id']}');
    expect(detail['is_joined'], isFalse);
    expect(detail['is_bookmarked'], isFalse);
    await steps.back();
  }, timeout: const Timeout(Duration(minutes: 5)));

  testWidgets(
      'garage, safety contacts, and profile changes persist through real APIs',
      (tester) async {
    final steps = await openApp(tester);
    await steps.nav('You');
    await steps.tap(find.text('Your garage'));
    await steps
        .tap(find.widgetWithText(FloatingActionButton, 'Add motorcycle'));
    await steps.enter('Brand', 'NativeQA');
    await steps.enter('Model', '${config.prefix}-bike');
    await steps.enter('Year (optional)', '${DateTime.now().year}');
    await steps.enter('Registration number (optional)', 'QA-${config.runId}');
    await steps.dismissKeyboard();
    await steps.tap(find.text('Save'));
    await steps.waitGone(steps.field('Brand'));
    await steps.reveal(find.text('NativeQA ${config.prefix}-bike'));
    final bikeCard = find
        .ancestor(
            of: find.text('NativeQA ${config.prefix}-bike'),
            matching: find.byType(Card))
        .first;
    await steps.tap(find.descendant(
        of: bikeCard, matching: find.byTooltip('Edit motorcycle')));
    await steps.enter('Model', '${config.prefix}-bike-edited');
    await steps.dismissKeyboard();
    await steps.tap(find.text('Save'));
    await steps.waitGone(steps.field('Brand'));
    final bikes = await backend.collection('/users/me/motorcycles');
    expect(
        bikes.where((b) =>
            b['make'] == 'NativeQA' &&
            b['model'] == '${config.prefix}-bike-edited'),
        hasLength(1));
    await steps.reveal(find.text('NativeQA ${config.prefix}-bike-edited'));
    await steps.checkpoint('04-garage-created-and-edited');
    await steps.back();

    await steps.tap(find.text('Safety contacts'));
    await steps.tap(find.byTooltip('Add safety contact'));
    await steps.enter('Name', '${config.prefix}-contact');
    await steps.enter('Relationship', 'Friend');
    await steps.enter('Phone number', '+919000000099');
    await steps.dismissKeyboard();
    await steps.tap(find.text('Save'));
    await steps.waitGone(steps.field('Name'));
    await steps.reveal(find.text('${config.prefix}-contact'));
    final contactCard = find
        .ancestor(
            of: find.text('${config.prefix}-contact'),
            matching: find.byType(Card))
        .first;
    await steps.tap(find.descendant(
        of: contactCard, matching: find.byTooltip('Edit contact')));
    await steps.enter('Name', '${config.prefix}-contact-edited');
    await steps.enter('Relationship', 'Family');
    await steps.dismissKeyboard();
    await steps.tap(find.text('Save'));
    await steps.waitGone(steps.field('Name'));
    final contacts = await backend.collection('/users/me/emergency-contacts');
    expect(
        contacts.where((c) =>
            c['name'] == '${config.prefix}-contact-edited' &&
            c['relationship'] == 'Family'),
        hasLength(1));
    await steps.reveal(find.text('${config.prefix}-contact-edited'));
    await steps.checkpoint('04-contact-created-and-edited');
    await steps.back();

    // Return to the top after the safety menu scrolled down the profile list.
    final profileScroll = steps.verticalScrollables.last;
    await tester.scrollUntilVisible(find.text('Edit profile'),
        -(tester.view.physicalSize.height / tester.view.devicePixelRatio) * .4,
        scrollable: profileScroll, maxScrolls: 40);
    await steps.tap(find.text('Edit profile'));
    await steps.enter('Full name', config.testProfileName);
    await steps.dismissKeyboard();
    await steps.tap(find.text('Save'));
    await steps.waitGone(steps.field('Full name'));
    await steps.waitFor(find.text(config.testProfileName));
    final profile = await backend.request('GET', '/users/me');
    expect(profile['full_name'], config.testProfileName);
    await steps.checkpoint('04-profile-persisted');
  }, timeout: const Timeout(Duration(minutes: 7)));

  testWidgets(
      'rental place search, booking review, and cancellation use the real service',
      (tester) async {
    final steps = await openApp(tester);
    await steps.nav('You');
    await steps.tap(find.text('Rent a bike'));
    await steps.tap(find.text('Choose a pickup area'));
    await steps.waitFor(steps.input('Search a town or place'));
    await tester.enterText(
        steps.input('Search a town or place'), config.rentalSearch);
    // The real geocoder returns a formatted name, e.g. "Fort Kochi, Kochi,
    // India". Await its result rather than assuming debounce + HTTP finishes
    // in a fixed delay or matching the shorter query as an exact title.
    final place = find.ancestor(
        of: find.textContaining(config.rentalSearch),
        matching: find.byType(ListTile));
    await steps.waitFor(place);
    await steps.dismissKeyboard();
    await steps.tap(place);
    await steps.reveal(find.text(backend.rental['bikeTitle']));
    await steps.checkpoint('05-rentals-search-results');
    await steps.tap(find.text(backend.rental['bikeTitle']));
    await steps.waitFor(find.text('Motorcycle details'));
    final before = (await backend.collection('/rent/bookings/me'))
        .map((b) => b['id'])
        .toSet();
    await steps.tap(find.text('Choose pickup date and time'));
    await steps.tap(find.byTooltip('Next month'), scroll: false);
    await steps.tap(find.text('15'), scroll: false);
    await steps.tap(find.text('OK'), scroll: false);
    await steps.tap(find.text('OK'), scroll: false);
    await steps.tap(find.text('Choose return date and time'));
    await steps.tap(find.text('OK'), scroll: false);
    await steps.tap(find.text('OK'), scroll: false);
    await steps.tap(find.text('Review booking'));
    await steps.waitFor(find.text('Review booking request'));
    await steps.checkpoint('05-rental-booking-review');
    await steps.tap(find.text('Send request'), scroll: false);
    await steps.waitFor(find.text('Booking requested'));
    final created = (await backend.collection('/rent/bookings/me'))
        .where((b) =>
            !before.contains(b['id']) &&
            b['listingId'] == config.rentalListingId &&
            b['renterUserId'] == backend.riderId)
        .toList();
    expect(created, hasLength(1),
        reason:
            'Exactly one booking should persist after one confirmed request.');
    final bookingId = created.single['id'].toString();
    backend.trackBooking(bookingId);
    expect(created.single['status'], 'PENDING');
    expect(created.single['paymentStatus'], 'UNPAID');
    await steps.tap(find.text('View booking details'));
    await steps.waitFor(find.text('Booking details'));
    final reference = find.text('Booking reference: $bookingId');
    await steps.waitFor(reference);
    await steps.tap(find.text('Cancel booking'));
    await steps.waitFor(find.text('Cancel this booking?'));
    await steps.tap(find.widgetWithText(FilledButton, 'Cancel booking'),
        scroll: false);
    await steps.waitFor(find.text('Booking cancelled.'));
    await steps.settle();
    final after = await backend.collection('/rent/bookings/me');
    expect(
        after.singleWhere((b) => b['id'] == bookingId)['status'], 'CANCELLED');
    await steps.reveal(reference);
    await steps.checkpoint('05-rental-cancelled');
  }, timeout: const Timeout(Duration(minutes: 7)));
}
