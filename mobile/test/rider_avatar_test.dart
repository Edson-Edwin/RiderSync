import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/widgets/rider_avatar.dart';

void main() {
  test('default profile avatars match the web assignment', () {
    expect(riderAvatarAsset('user1'), 'assets/avatars/pink.webp');
    expect(riderAvatarAsset('user2'), 'assets/avatars/purple.webp');
  });
  testWidgets(
      'offline profile avatars are grey and unsafe URLs use local assets',
      (tester) async {
    await tester.pumpWidget(const MaterialApp(
        home: Scaffold(
            body: RiderAvatar(
                userId: 'user2', offline: true, url: 'javascript:alert(1)'))));
    await tester.pumpAndSettle();
    expect(find.byType(ColorFiltered), findsOneWidget);
    final image = tester.widget<Image>(find.byType(Image));
    expect((image.image as AssetImage).assetName, 'assets/avatars/purple.webp');
  });
}
