import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/widgets/rider_avatar.dart';

class _PhotoClient extends Fake implements HttpClient {
  final List<int> bytes;
  _PhotoClient(this.bytes);
  @override
  Future<HttpClientRequest> getUrl(Uri url) async => _PhotoRequest(bytes);
}

class _PhotoRequest extends Fake implements HttpClientRequest {
  final List<int> bytes;
  _PhotoRequest(this.bytes);
  @override
  Future<HttpClientResponse> close() async => _PhotoResponse(bytes);
}

class _PhotoResponse extends Fake implements HttpClientResponse {
  final List<int> bytes;
  _PhotoResponse(this.bytes);
  @override
  int get statusCode => HttpStatus.ok;
  @override
  int get contentLength => bytes.length;
  @override
  HttpClientResponseCompressionState get compressionState =>
      HttpClientResponseCompressionState.notCompressed;
  @override
  StreamSubscription<List<int>> listen(void Function(List<int>)? onData,
          {Function? onError, void Function()? onDone, bool? cancelOnError}) =>
      Stream.value(bytes).listen(onData,
          onError: onError, onDone: onDone, cancelOnError: cancelOnError);
}

Future<ImageInfo> _decode(ImageProvider provider) async {
  final pending = Completer<ImageInfo>();
  final stream = provider.resolve(ImageConfiguration.empty);
  final listener = ImageStreamListener((info, _) => pending.complete(info),
      onError: pending.completeError);
  stream.addListener(listener);
  try {
    return await pending.future;
  } finally {
    stream.removeListener(listener);
  }
}

void main() {
  test('default profile avatars match the web assignment', () {
    expect(riderAvatarAsset('user1'), 'assets/avatars/pink.webp');
    expect(riderAvatarAsset('user2'), 'assets/avatars/purple.webp');
  });
  testWidgets('photos decode to cover the avatar at physical pixel density',
      (tester) async {
    // A non-square photo exercises the crop. A width-only resize would
    // leave the shorter dimension blurry.
    final client =
        _PhotoClient(File('assets/brand/ride-hero.jpg').readAsBytesSync());
    final previous = debugNetworkImageHttpClientProvider;
    debugNetworkImageHttpClientProvider = () => client;
    const url = 'https://example.test/avatar';
    try {
      final original =
          (await tester.runAsync(() => _decode(const NetworkImage(url))))!;
      addTearDown(original.dispose);
      final ratio = original.image.width / original.image.height;
      for (final size in [38.0, 64.0]) {
        await tester.pumpWidget(MediaQuery(
            data: const MediaQueryData(devicePixelRatio: 3),
            child: RiderAvatar(userId: 'test', size: size, url: url)));
        final image = tester.widget<Image>(find.byType(Image));
        final photo = (await tester.runAsync(() => _decode(image.image)))!;
        try {
          expect(photo.image.height, size * 3);
          expect(photo.image.width, closeTo(size * 3 * ratio, 1));
          expect(photo.sizeBytes, lessThan(original.sizeBytes));
          if (const bool.fromEnvironment('LIVE_WORK_BENCHMARK')) {
            debugPrint(
                'AVATAR_BYTES size=$size source=${original.sizeBytes} decoded=${photo.sizeBytes}');
          }
        } finally {
          photo.dispose();
        }
      }
    } finally {
      debugNetworkImageHttpClientProvider = previous;
    }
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
