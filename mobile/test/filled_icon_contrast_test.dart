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
import 'package:roadsync_mobile/screens/profile_screen.dart';
import 'package:roadsync_mobile/screens/ride_details_tabs/discussion_tab.dart';
import 'package:roadsync_mobile/theme/app_theme.dart';

void main() {
  http.Response response(Object data) => http.Response(jsonEncode(data), 200);

  Future<http.Response> readRequest(http.Request request) async {
    if (request.url.path.endsWith('/users/me')) {
      return response(
          {'id': 'me', 'email': 'me@example.com', 'full_name': 'Rider'});
    }
    if (request.url.path.endsWith('/chat/messages')) {
      return response({'messages': [], 'has_more': false});
    }
    return response([]);
  }

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({'access_token': 'test'});
    ApiClient.setBaseUrl('http://localhost/api/v1');
    ApiClient.client = MockClient(readRequest);
  });
  tearDown(() {
    ApiClient.client.close();
    ApiClient.onSessionExpired = null;
  });

  Future<void> host(WidgetTester tester, Widget screen) async {
    await tester.pumpWidget(ProviderScope(
        child: MaterialApp(
            theme: AppTheme.lightTheme, home: Scaffold(body: screen))));
    await tester.pumpAndSettle();
  }

  void expectVisibleForeground(
      WidgetTester tester, Finder glyph, Color foreground) {
    final context = tester.element(glyph);
    final background =
        context.findAncestorWidgetOfExactType<Material>()!.color!;
    final light = foreground.computeLuminance();
    final dark = background.computeLuminance();
    final ratio = light > dark
        ? (light + .05) / (dark + .05)
        : (dark + .05) / (light + .05);
    expect(foreground, Theme.of(context).colorScheme.onPrimary);
    expect(background, Theme.of(context).colorScheme.primary);
    expect(ratio, greaterThanOrEqualTo(3),
        reason: 'Action glyph must contrast with its actual rendered fill');
  }

  testWidgets('profile camera has a visible glyph and a 48dp target',
      (tester) async {
    await host(tester, ProfileScreen(onLogout: () {}));
    final icon = find.byIcon(Icons.add_a_photo_outlined);
    expectVisibleForeground(
        tester, icon, IconTheme.of(tester.element(icon)).color!);
    final target = find.byTooltip('Change profile photo');
    expect(tester.getSize(target).width, greaterThanOrEqualTo(48));
    expect(tester.getSize(target).height, greaterThanOrEqualTo(48));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
      'chat send arrow and pending spinner contrast with their rendered fill',
      (tester) async {
    final pending = Completer<http.Response>();
    var posts = 0;
    ApiClient.client = MockClient((request) {
      if (request.method == 'POST' &&
          request.url.path.endsWith('/chat/messages')) {
        posts++;
        return pending.future;
      }
      return readRequest(request);
    });
    await host(
        tester,
        DiscussionTab(
            ride: RideModel(id: 'ride', title: 'Ride', creatorId: 'me')));
    final arrow = find.byIcon(Icons.arrow_upward);
    expectVisibleForeground(
        tester, arrow, IconTheme.of(tester.element(arrow)).color!);
    await tester.enterText(find.byType(TextField), 'Meet at the start');
    await tester.tap(find.byTooltip('Send message'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    expect(posts, 1);
    final spinner = find.descendant(
        of: find.byTooltip('Send message'),
        matching: find.byType(CircularProgressIndicator));
    expect(spinner, findsOneWidget);
    expectVisibleForeground(tester, spinner,
        tester.widget<CircularProgressIndicator>(spinner).color!);
    expect(
        tester
            .widget<IconButton>(find.byWidgetPredicate((widget) =>
                widget is IconButton && widget.tooltip == 'Send message'))
            .onPressed,
        isNull);
    pending.complete(response({'id': 'sent'}));
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.arrow_upward), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
}
