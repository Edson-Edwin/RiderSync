import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/models/ride_model.dart';
import 'package:roadsync_mobile/screens/create_event_screen.dart';
import 'package:roadsync_mobile/screens/event_details_screen.dart';
import 'package:roadsync_mobile/screens/ride_details_screen.dart';
import 'package:roadsync_mobile/screens/ride_details_tabs/discussion_tab.dart';
import 'package:roadsync_mobile/screens/ride_details_tabs/riders_tab.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  http.Response response(Object data) => http.Response(jsonEncode(data), 200);
  final ride = RideModel(id: 'ride', title: 'Coastal ride', creatorId: 'owner');
  Map<String, dynamic> event() => {
        'id': 'event',
        'title': 'Weekend meetup',
        'event_type': 'MEETUP',
        'status': 'PUBLISHED',
        'start_at': DateTime.now()
            .add(const Duration(days: 7))
            .toUtc()
            .toIso8601String(),
        'capacity': 2,
        'attendee_count': 2,
      };

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
  });
  tearDown(() {
    ApiClient.client.close();
    ApiClient.onSessionExpired = null;
  });
  Future<void> host(WidgetTester tester, Widget child) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(theme: AppTheme.lightTheme, home: child)));
    await tester.pumpAndSettle();
  }

  testWidgets('persisted waitlist membership can be cancelled after reopening',
      (tester) async {
    var status = 'WAITLISTED';
    var cancellations = 0;
    ApiClient.client = MockClient((request) async {
      if (request.method == 'DELETE') {
        expect(request.url.path, '/api/v1/events/event/rsvp');
        cancellations++;
        status = 'CANCELLED';
        return response({'message': 'RSVP cancelled'});
      }
      return response({...event(), 'rsvp_status': status, 'is_joined': false});
    });
    await host(tester, const EventDetailsScreen(id: 'event'));
    await tester.ensureVisible(find.text('Leave waitlist'));
    await tester.tap(find.text('Leave waitlist'));
    await tester.pumpAndSettle();
    expect(cancellations, 1);
    expect(find.text('Join waitlist'), findsOneWidget);
    expect(find.text('Cancel my RSVP'), findsNothing);
  });

  testWidgets(
      'RSVP conflict reloads persisted membership instead of offering another join',
      (tester) async {
    var eventReads = 0;
    var joins = 0;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/users/me')) {
        return response({'id': 'me', 'email': 'rider@example.com'});
      }
      if (request.method == 'POST') {
        expect(request.url.path, '/api/v1/events/event/rsvp');
        joins++;
        return http.Response(
            '{"error":"already registered for this event"}', 409);
      }
      expect(request.url.path, '/api/v1/events/event');
      eventReads++;
      return response({
        ...event(),
        'is_joined': false,
        if (eventReads > 1) 'rsvp_status': 'WAITLISTED',
      });
    });
    await host(tester, const EventDetailsScreen(id: 'event'));
    expect(find.text('Event details'), findsOneWidget);
    expect(find.text('Join waitlist'), findsOneWidget);
    await tester.ensureVisible(find.text('Join waitlist'));
    await tester.tap(find.text('Join waitlist'));
    await tester.pumpAndSettle();
    expect(joins, 1);
    expect(eventReads, 2);
    expect(find.text('Leave waitlist'), findsOneWidget);
    expect(find.text('Join waitlist'), findsNothing);
    expect(find.text('Cancel my RSVP'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
      'event refresh separates unavailable, rejected, promoted and closed waitlists',
      (tester) async {
    var fields = <String, dynamic>{
      ...event(),
      'registration_open': true,
      'waitlist_available': false,
    };
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/users/me')) {
        return response({'id': 'me', 'email': 'rider@example.com'});
      }
      expect(request.method, 'GET');
      expect(request.url.path, '/api/v1/events/event');
      return response(fields);
    });
    await host(tester, const EventDetailsScreen(id: 'event'));
    expect(find.textContaining('full and has no waitlist'), findsOneWidget);
    expect(find.text('Join waitlist'), findsNothing);

    Future<void> refresh(Map<String, dynamic> next) async {
      fields = {...fields, ...next};
      await tester.tap(find.byTooltip('Refresh event'));
      await tester.pumpAndSettle();
    }

    await refresh({
      'rsvp_status': 'REJECTED',
      'is_joined': true,
      'waitlist_available': true,
    });
    expect(
        find.textContaining('Your registration was declined.'), findsOneWidget);
    expect(find.text('Join waitlist'), findsNothing);
    expect(find.text('Your place is confirmed.'), findsNothing);

    await refresh({'rsvp_status': 'WAITLISTED', 'is_joined': false});
    expect(find.text('Leave waitlist'), findsOneWidget);
    expect(find.text('My guest reference'), findsOneWidget);
    expect(find.text('My entry pass'), findsNothing);

    await refresh({'rsvp_status': 'GOING', 'is_joined': true});
    expect(find.text('Your place is confirmed.'), findsOneWidget);
    expect(find.text('My entry pass'), findsOneWidget);
    expect(find.text('Leave waitlist'), findsNothing);

    await refresh({'rsvp_status': 'WAITLISTED', 'status': 'CANCELLED'});
    expect(find.text('This event is cancelled.'), findsOneWidget);
    expect(
        find.text('You were on the waitlist for this event.'), findsOneWidget);
    expect(find.textContaining('You’re on the waitlist.'), findsNothing);
    expect(find.text('Leave waitlist'), findsNothing);
  });

  testWidgets('past and paid events do not offer an invalid registration',
      (tester) async {
    var data = {
      ...event(),
      'start_at': DateTime.now()
          .subtract(const Duration(days: 1))
          .toUtc()
          .toIso8601String()
    };
    ApiClient.client = MockClient((_) async => response(data));
    await host(tester, const EventDetailsScreen(id: 'past'));
    expect(find.text('Registration is closed for this event.'), findsOneWidget);
    expect(find.text('Join event'), findsNothing);
    data = {...event(), 'is_paid': true};
    await tester.pumpWidget(const SizedBox());
    await host(tester, const EventDetailsScreen(id: 'paid'));
    expect(find.textContaining('Ticket checkout is currently unavailable'),
        findsOneWidget);
    expect(find.text('Join waitlist'), findsNothing);
  });

  testWidgets(
      'sending a message preserves the next draft typed during delivery',
      (tester) async {
    final delivered = Completer<http.Response>();
    ApiClient.client = MockClient((request) async {
      if (request.method == 'POST') return delivered.future;
      if (request.url.path.endsWith('/chat/messages')) {
        return response({'messages': []});
      }
      if (request.url.path.endsWith('/users/me')) {
        return response(
            {'id': 'me', 'email': 'rider@example.com', 'full_name': 'Rider'});
      }
      return response([]);
    });
    await host(tester, Scaffold(body: DiscussionTab(ride: ride)));
    await tester.enterText(find.byType(TextField), 'First message');
    await tester.tap(find.byTooltip('Send message'));
    await tester.pump();
    await tester.enterText(find.byType(TextField), 'Next message');
    delivered.complete(response({'content': 'First message'}));
    await tester.pumpAndSettle();
    expect(find.text('Next message'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'revoked private membership hides member actions even when ride fetch fails',
      (tester) async {
    var member = true;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/membership')) {
        return response({'member': member, 'user_id': 'me'});
      }
      if (request.url.path.endsWith('/rides/ride')) {
        return member
            ? response({
                ...ride.toJson(),
                'privacy': 'PRIVATE',
                'join_code': 'FRIENDS01'
              })
            : http.Response('{"error":"Private ride"}', 403);
      }
      if (request.url.path.endsWith('/users/me')) {
        return response({'id': 'me', 'email': 'rider@example.com'});
      }
      if (request.url.path.endsWith('/chat/messages')) {
        return response({'messages': []});
      }
      return response([]);
    });
    await host(tester, RideDetailsScreen(ride: ride));
    expect(find.text('Live ride map'), findsOneWidget);
    expect(find.text('Code: FRIENDS01'), findsOneWidget);
    member = false;
    await tester.tap(find.byTooltip('Refresh ride'));
    await tester.pumpAndSettle();
    expect(find.text('Live ride map'), findsNothing);
    expect(find.text('Code: FRIENDS01'), findsNothing);
    expect(find.text(ride.title), findsNothing);
    expect(find.text('Route'), findsNothing);
    expect(find.text('Join this ride'), findsNothing);
    expect(find.textContaining('Private ride'), findsWidgets);
    member = true;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('Code: FRIENDS01'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('an unknown visibility does not offer public joining',
      (tester) async {
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/membership')) {
        return response({'member': false, 'user_id': 'visitor'});
      }
      if (request.url.path.endsWith('/rides/ride')) {
        return response({...ride.toJson(), 'privacy': 'FRIENDS'});
      }
      return response([]);
    });
    await host(tester, RideDetailsScreen(ride: ride));
    expect(find.text('Visibility unavailable'), findsOneWidget);
    expect(find.text('Open ride'), findsNothing);
    expect(find.text('Join this ride'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'organizer removes a rider only after confirmation and reloads the crew',
      (tester) async {
    var removed = false;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/leadership')) {
        return response(
            {'owner_id': 'owner', 'revision': 1, 'offers': [], 'history': []});
      }
      if (request.method == 'DELETE') {
        expect(request.url.path, '/api/v1/rides/ride/participants/member');
        removed = true;
        return http.Response('', 204);
      }
      return response([
        {
          'user_id': 'owner',
          'full_name': 'Organizer',
          'role': 'CREATOR',
          'status': 'ACCEPTED'
        },
        if (!removed)
          {
            'user_id': 'member',
            'full_name': 'Jamie',
            'role': 'MEMBER',
            'status': 'ACCEPTED'
          }
      ]);
    });
    await host(
        tester,
        Scaffold(
            body: RidersTab(
                ride: ride, userId: 'owner', isOwner: true, isMember: true)));
    await tester.tap(find.byTooltip('Manage Jamie'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Remove rider'));
    await tester.pumpAndSettle();
    expect(removed, isFalse);
    await tester.tap(find.text('Remove rider'));
    await tester.pumpAndSettle();
    expect(removed, isTrue);
    expect(find.text('Jamie'), findsNothing);
    expect(find.byTooltip('Manage Organizer'), findsNothing);
  });

  testWidgets(
      'role handover needs confirmation and a stale offer disappears after refresh',
      (tester) async {
    var stale = false;
    var attempts = 0;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/participants')) {
        return response([
          {
            'user_id': 'me',
            'role': 'RIDER',
            'status': 'ACCEPTED',
            'full_name': 'Anu'
          }
        ]);
      }
      if (request.method == 'POST') {
        expect(
            request.url.path, '/api/v1/rides/ride/leadership/offers/o1/accept');
        expect(jsonDecode(request.body), {'revision': 3});
        attempts++;
        stale = true;
        return http.Response('{"message":"Offer cancelled"}', 409);
      }
      return response({
        'owner_id': 'owner',
        'revision': stale ? 4 : 3,
        'offers': [
          if (!stale) {'id': 'o1', 'user_id': 'me', 'role': 'OWNER'}
        ],
        'history': []
      });
    });
    await host(tester,
        Scaffold(body: RidersTab(ride: ride, userId: 'me', isMember: true)));
    expect(find.text('Invite a rider'), findsNothing);
    await tester.tap(find.text('Accept offer'));
    await tester.pumpAndSettle();
    expect(attempts, 0);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(attempts, 0);
    await tester.tap(find.text('Accept offer'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Accept ownership'));
    await tester.pumpAndSettle();
    expect(attempts, 1);
    expect(find.text('Accept offer'), findsNothing);
    expect(find.textContaining('Review the latest crew'), findsOneWidget);
    expect(find.text('Invite a rider'), findsNothing);
  });

  testWidgets(
      'owner grants only to accepted participants and loses controls offline',
      (tester) async {
    bool offline = false, offered = false;
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/participants')) {
        return response([
          {
            'user_id': 'member',
            'full_name': 'Jamie',
            'role': 'RIDER',
            'status': 'ACCEPTED'
          },
          {
            'user_id': 'invited',
            'full_name': 'Ash',
            'role': 'RIDER',
            'status': 'INVITED'
          },
        ]);
      }
      if (offline) throw http.ClientException('offline', request.url);
      if (request.method == 'POST') {
        expect(request.url.path, '/api/v1/rides/ride/leadership/offers');
        expect(jsonDecode(request.body),
            {'user_id': 'member', 'role': 'CO_LEADER', 'revision': 9});
        offered = true;
      }
      return response({
        'owner_id': 'owner',
        'revision': offered ? 10 : 9,
        'offers': [
          if (offered) {'id': 'o', 'user_id': 'member', 'role': 'CO_LEADER'}
        ],
        'history': []
      });
    });
    await host(
        tester,
        Scaffold(
            body: RidersTab(
                ride: ride, userId: 'owner', isMember: true, isOwner: true)));
    await tester.tap(find.byTooltip('Manage Ash'));
    await tester.pumpAndSettle();
    expect(find.text('Offer co-leader role'), findsNothing);
    await tester.tapAt(const Offset(5, 5));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Manage Jamie'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Offer co-leader role'));
    await tester.pumpAndSettle();
    expect(find.text('Co-leader offered to Jamie'), findsOneWidget);
    expect(find.text('Cancel offer'), findsOneWidget);
    offline = true;
    await tester.tap(find.byTooltip('Refresh riders'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Ride roles unavailable'), findsOneWidget);
    expect(find.text('Cancel offer'), findsNothing);
    expect(find.byTooltip('Manage Jamie'), findsNothing);
  });

  testWidgets(
      'co-leader reviews before starting and loses finish access as a sweep',
      (tester) async {
    var role = 'CO_LEADER';
    var status = 'PLANNED';
    final actions = <String>[];
    ApiClient.client = MockClient((request) async {
      if (request.url.path.endsWith('/membership')) {
        return response({
          'user_id': 'me',
          'member': true,
          'status': 'ACCEPTED',
          'role': role
        });
      }
      if (request.url.path.endsWith('/start')) {
        expect(request.method, 'POST');
        actions.add('start');
        status = 'ACTIVE';
        return response({});
      }
      if (request.url.path.endsWith('/end')) {
        expect(request.method, 'POST');
        actions.add('end');
        status = 'COMPLETED';
        return response({});
      }
      if (request.url.path.endsWith('/rides/ride')) {
        return response(
            {...ride.toJson(), 'privacy': 'PRIVATE', 'status': status});
      }
      if (request.url.path.endsWith('/updates')) {
        return response({'can_manage': false, 'recipients': [], 'updates': []});
      }
      if (request.url.path.endsWith('/leadership')) {
        return response(
            {'owner_id': 'owner', 'revision': 0, 'offers': [], 'history': []});
      }
      return response([]);
    });
    await host(tester, RideDetailsScreen(ride: ride));
    expect(find.text('Start ride'), findsOneWidget);
    await tester.tap(find.text('Start ride'));
    await tester.pumpAndSettle();
    expect(actions, isEmpty);
    final review =
        find.widgetWithText(AlertDialog, 'Review the current ride plan');
    await tester
        .tap(find.descendant(of: review, matching: find.text('Start ride')));
    await tester.pumpAndSettle();
    expect(actions, ['start']);
    expect(find.text('Finish ride'), findsOneWidget);
    role = 'SWEEP';
    await tester.tap(find.byTooltip('Refresh ride'));
    await tester.pumpAndSettle();
    expect(find.text('Finish ride'), findsNothing);
    expect(find.text('Live ride map'), findsOneWidget);
    role = 'CO_LEADER';
    await tester.tap(find.byTooltip('Refresh ride'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Finish ride'));
    await tester.pumpAndSettle();
    expect(find.text('Finish this ride?'), findsOneWidget);
    expect(actions, ['start']);
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    expect(actions, ['start', 'end']);
    expect(find.text('Ride recap and arrivals'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'event capacity rejects zero and fractional places before publishing',
      (tester) async {
    var writes = 0;
    ApiClient.client = MockClient((request) async {
      if (request.method == 'POST') writes++;
      return response({});
    });
    await host(tester, const CreateEventScreen());
    await tester.scrollUntilVisible(
        find.widgetWithText(TextFormField, 'Capacity (optional)'), 300,
        scrollable: find.byType(Scrollable).first);
    await tester.enterText(
        find.widgetWithText(TextFormField, 'Capacity (optional)'), '0');
    await tester.ensureVisible(find.text('Publish event'));
    await tester.tap(find.text('Publish event'));
    await tester.pumpAndSettle();
    expect(find.text('Enter a positive whole number'), findsOneWidget);
    expect(writes, 0);
  });
}
