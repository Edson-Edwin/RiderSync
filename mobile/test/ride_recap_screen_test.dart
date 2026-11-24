import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/screens/ride_recap_screen.dart';
import 'package:roadsync_mobile/services/manual_sos_service.dart';

const _path = '/api/v1/rides/private-ride/recap';
const _revision1 = 'e837f630-0142-4694-b5e6-000000000001';
const _revision2 = 'e837f630-0142-4694-b5e6-000000000002';
const _revision3 = 'e837f630-0142-4694-b5e6-000000000003';
const _token = 'e837f630-0142-4694-b5e6-000000000004';
const _photo = 'e837f630-0142-4694-b5e6-000000000005';
const _fixturePng =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC';

http.Response _ok(Object body) => http.Response(jsonEncode(body), 200);

Map<String, dynamic> _record({
  bool owner = true,
  bool reported = false,
  bool approved = false,
  int approvals = 0,
  String? revision,
  String? link,
  Map<String, dynamic>? preview,
}) =>
    {
      'owner': owner,
      'approved': approved,
      'approvals': approvals,
      'required': 2,
      'arrivals': [
        {'user_id': 'me', 'reported': reported},
        {'user_id': 'friend', 'reported': false},
      ],
      'my_photos': [],
      'preview': preview,
      'revision': revision,
      'link_token': link,
    };

http.Response _roster() => _ok([
      {'user_id': 'friend', 'full_name': 'Asha Patel'},
    ]);

Future<void> _open(WidgetTester tester) async {
  tester.view.physicalSize = const Size(390, 844);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(const MaterialApp(
      home: RideRecapScreen(rideId: 'private-ride', userId: 'me')));
  await tester.pumpAndSettle();
}

Future<Finder> _reveal(WidgetTester tester, String text) async {
  final list = find.byType(Scrollable).first;
  tester.state<ScrollableState>(list).position.jumpTo(0);
  await tester.pumpAndSettle();
  final label = find.text(text);
  await tester.scrollUntilVisible(label, 185, scrollable: list);
  await tester.pumpAndSettle();
  return label;
}

Future<void> _tap(WidgetTester tester, String text) async {
  final label = await _reveal(tester, text);
  await tester.tap(label);
  await tester.pumpAndSettle();
}

Future<void> _expectEnabled(
    WidgetTester tester, String text, bool expected) async {
  final label = await _reveal(tester, text);
  final button = find.ancestor(
      of: label,
      matching:
          find.byWidgetPredicate((widget) => widget is ButtonStyleButton));
  expect(tester.widget<ButtonStyleButton>(button).enabled, expected);
}

void main() {
  setUp(() {
    ApiClient.setBaseUrl('http://localhost/api/v1');
    FlutterSecureStorage.setMockInitialValues(
        {'access_token': 'recap-account'});
  });
  tearDown(() => ApiClient.client.close());

  testWidgets('arrival stays private and publishing is pinned to group consent',
      (tester) async {
    String? revision, link;
    var reported = false;
    var approved = false;
    var friendApproved = false;
    var includeRoute = false;
    final writes = <String>[];
    final clipboard = <String>[];
    final platform = tester.binding.defaultBinaryMessenger;
    platform.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        clipboard.add((call.arguments as Map)['text'] as String);
      }
      return null;
    });
    addTearDown(
        () => platform.setMockMethodCallHandler(SystemChannels.platform, null));

    ApiClient.client = MockClient((request) async {
      expect(request.headers['Authorization'], 'Bearer recap-account');
      final path = request.url.path;
      if (path.endsWith('/participants')) return _roster();
      if (path == _path && request.method == 'GET') {
        return _ok(_record(
          reported: reported,
          approved: approved,
          approvals: (approved ? 1 : 0) + (friendApproved ? 1 : 0),
          revision: revision,
          link: link,
          preview: revision == null
              ? null
              : {
                  'planned_km': includeRoute ? 43.5 : null,
                  'planned_stops': includeRoute ? 4 : null,
                  'photos': [],
                },
        ));
      }
      expect(request.method, 'PUT');
      final action = request.url.pathSegments.last;
      writes.add(action);
      final body = jsonDecode(request.body) as Map<String, dynamic>;
      switch (path) {
        case '$_path/arrival':
          expect(body, {'reported': !reported});
          reported = !reported;
        case '$_path/prepare':
          expect(
              body, {'include_route': revision != null, 'revision': revision});
          includeRoute = revision != null;
          revision = includeRoute ? _revision2 : _revision1;
        case '$_path/approval':
          expect(body, {'enabled': true, 'revision': _revision2});
          approved = true;
        case '$_path/publication':
          expect(body, {'enabled': link == null, 'revision': _revision2});
          expect(approved && friendApproved, isTrue);
          if (link == null) {
            link = _token;
          } else {
            link = null;
            revision = _revision3;
            approved = false;
            friendApproved = false;
          }
        default:
          throw StateError('Unexpected request ${request.url}');
      }
      return http.Response('', 204);
    });

    await _open(tester);
    expect(find.text('You · No report yet'), findsOneWidget);
    expect(find.text('Asha Patel · No report yet'), findsOneWidget);
    await _tap(tester, 'Report my arrival');
    expect(find.text('You · Arrival reported'), findsOneWidget);
    expect(find.text('Asha Patel · No report yet'), findsOneWidget);
    expect(link, isNull);
    await _tap(tester, 'Withdraw my arrival report');
    expect(find.text('You · No report yet'), findsOneWidget);

    await _tap(tester, 'Prepare without route summary');
    await _expectEnabled(tester, 'Approve this public preview', false);
    await _expectEnabled(tester, 'Publish link for anyone to view', false);
    expect(find.textContaining('Planned distance:'), findsNothing);
    expect(find.textContaining('Planned stops:'), findsNothing);

    await _tap(tester, 'Include planned route summary');
    await _reveal(tester, 'Planned distance: 43.5 km');
    expect(find.text('Planned stops: 4'), findsOneWidget);
    expect(find.textContaining('Recorded distance:'), findsNothing);
    await _tap(tester, 'Approve this public preview');
    await _reveal(tester, '1 of 2 participants approved this preview.');
    await _expectEnabled(tester, 'Publish link for anyone to view', false);
    expect(link, isNull);

    friendApproved = true;
    await tester.tap(find.byTooltip('Refresh recap'));
    await tester.pumpAndSettle();
    await _expectEnabled(tester, 'Publish link for anyone to view', true);
    await _tap(tester, 'Publish link for anyone to view');
    await _reveal(tester, 'Anyone with the link can view this preview.');
    final origin = ManualSosService.origin;
    if (origin != null) {
      await _tap(tester, 'Copy public recap link');
      expect(clipboard,
          [origin.replace(path: '/recap', fragment: _token).toString()]);
    } else {
      await _reveal(
          tester, 'Open RiderSync on the web to copy the public link.');
      expect(find.text('Copy public recap link'), findsNothing);
      expect(clipboard, isEmpty);
    }

    await _tap(tester, 'Disable public link');
    await _reveal(tester, '0 of 2 participants approved this preview.');
    await _expectEnabled(tester, 'Publish link for anyone to view', false);
    expect(
        find.text('Anyone with the link can view this preview.'), findsNothing);
    expect(find.text('Disable public link'), findsNothing);
    expect(link, isNull);
    expect(writes, [
      'arrival',
      'arrival',
      'prepare',
      'prepare',
      'approval',
      'publication',
      'publication',
    ]);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('account switch removes private recap and ignores a late reload',
      (tester) async {
    const preview = {
      'planned_km': null,
      'planned_stops': 3,
      'photos': [
        {'id': _photo, 'media_type': 'image/png', 'image': _fixturePng},
      ],
    };
    final snapshot =
        _record(owner: false, revision: _revision1, preview: preview);
    final pending = Completer<http.Response>();
    var reads = 0;
    ApiClient.client = MockClient((request) async {
      expect(request.headers['Authorization'], 'Bearer recap-account');
      expect(request.method, 'GET');
      if (request.url.path.endsWith('/participants')) return _roster();
      expect(request.url.path, _path);
      return ++reads == 1 ? _ok(snapshot) : await pending.future;
    });
    await _open(tester);
    expect(find.text('Asha Patel · No report yet'), findsOneWidget);
    await _reveal(tester, 'Planned stops: 3');
    expect(find.textContaining('Planned distance:'), findsNothing);
    expect(find.text('Photo 1 of 1'), findsOneWidget);
    expect(find.text('Disable public link'), findsNothing);
    expect(find.text('Publish link for anyone to view'), findsNothing);

    await tester.tap(find.byTooltip('Refresh recap'));
    await tester.pump();
    expect(reads, 2);
    await SecureStorage.saveTokens(accessToken: 'different-rider');
    await tester.pumpAndSettle();
    expect(find.text('Reopen this ride with the current account.'),
        findsOneWidget);
    expect(find.text('Planned stops: 3'), findsNothing);
    expect(find.text('Asha Patel · No report yet'), findsNothing);
    expect(find.text('Photo 1 of 1'), findsNothing);
    expect(find.byType(Image), findsNothing);

    pending.complete(_ok(snapshot));
    await tester.pumpAndSettle();
    expect(find.text('Recap unavailable'), findsOneWidget);
    expect(find.text('Planned stops: 3'), findsNothing);
    expect(find.text('Asha Patel · No report yet'), findsNothing);
    expect(find.byType(Image), findsNothing);
    expect(reads, 2);
    await tester.pumpWidget(const SizedBox());
  });
}
