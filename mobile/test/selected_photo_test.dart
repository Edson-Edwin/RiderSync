import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image_picker/image_picker.dart';
import 'package:roadsync_mobile/core/errors/exceptions.dart';
import 'package:roadsync_mobile/core/network/api_client.dart';
import 'package:roadsync_mobile/core/storage/secure_storage.dart';
import 'package:roadsync_mobile/services/media_service.dart';
import 'package:roadsync_mobile/services/selected_photo.dart';

class _PhotoPicker extends Fake implements ImagePicker {
  String? failure;
  @override
  Future<XFile?> pickImage({
    required ImageSource source,
    double? maxWidth,
    double? maxHeight,
    int? imageQuality,
    CameraDevice preferredCameraDevice = CameraDevice.rear,
    bool requestFullMetadata = true,
  }) async {
    expect(source, ImageSource.gallery);
    expect(requestFullMetadata, isFalse);
    expect((maxWidth, maxHeight), (1024.0, 1024.0));
    if (failure != null) throw PlatformException(code: failure!);
    return null;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('photo selection accepts cancellation and explains restricted access',
      () async {
    final picker = _PhotoPicker();
    Future<XFile?> pick() =>
        pickRiderPhoto(maxDimension: 1024, quality: 70, picker: picker);
    expect(await pick(), isNull);
    picker.failure = 'photo_access_restricted';
    await expectLater(
        pick(),
        throwsA(isA<FormatException>()
            .having((e) => e.message, 'recovery', contains('Settings'))));
  });

  const channel = MethodChannel('io.ridersync.mobile/image');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  group('iPhone photo processing', () {
    setUp(() => debugDefaultTargetPlatformOverride = TargetPlatform.iOS);
    tearDown(() {
      debugDefaultTargetPlatformOverride = null;
      messenger.setMockMethodCallHandler(channel, null);
    });
    final selected = XFile('/tmp/selected-fixture.heic');
    test(
        'keeps only processed bytes within the private endpoint limit and fails closed on conversion error',
        () async {
      const limit = 320 * 1024;
      Uint8List bytes = Uint8List.fromList([255, 216, 255, 217]);
      var fail = false;
      messenger.setMockMethodCallHandler(channel, (call) async {
        expect(call.method, 'normalizePhoto');
        expect(call.arguments, {'path': selected.path, 'maxBytes': limit});
        if (fail) throw PlatformException(code: 'invalid_image');
        return bytes;
      });
      expect(await readUploadPhoto(selected, limit), bytes);
      bytes = Uint8List(limit + 1);
      await expectLater(
          readUploadPhoto(selected, limit), throwsFormatException);
      fail = true;
      await expectLater(
          readUploadPhoto(selected, limit), throwsFormatException);
    });
    test('switching accounts while normalizing a photo prevents upload',
        () async {
      FlutterSecureStorage.setMockInitialValues({});
      final started = Completer<void>();
      final normalized = Completer<Uint8List>();
      messenger.setMockMethodCallHandler(channel, (_) async {
        started.complete();
        return normalized.future;
      });
      final original = ApiClient.client;
      var sent = 0;
      ApiClient.client = MockClient((_) async {
        sent++;
        return http.Response('{}', 200);
      });
      addTearDown(() {
        ApiClient.client.close();
        ApiClient.client = original;
      });
      final upload = MediaService.upload(selected);
      await started.future;
      await SecureStorage.saveTokens(accessToken: 'second');
      normalized.complete(Uint8List.fromList([255, 216, 255, 217]));
      await expectLater(upload, throwsA(isA<UnauthorizedException>()));
      expect(sent, 0);
    });
  });
}
