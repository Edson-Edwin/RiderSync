import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';

Future<XFile?> pickRiderPhoto({
  ImageSource source = ImageSource.gallery,
  required double maxDimension,
  required int quality,
  ImagePicker? picker,
}) async {
  try {
    return await (picker ?? ImagePicker()).pickImage(
      source: source,
      maxWidth: maxDimension,
      maxHeight: maxDimension,
      imageQuality: quality,
      requestFullMetadata: false,
    );
  } on PlatformException catch (error) {
    throw FormatException(switch (error.code) {
      'camera_access_denied' =>
        'Camera access is off. Choose a photo from your library or enable the camera in Settings.',
      'camera_access_restricted' =>
        'Camera access is restricted on this device. Choose a photo from your library.',
      'photo_access_denied' ||
      'photo_access_restricted' =>
        'Photo access is restricted. Choose an available photo or review access in Settings.',
      _ => 'This photo could not be opened. Try another photo.',
    });
  }
}

Future<Uint8List> readUploadPhoto(XFile photo, int maxBytes) async {
  final tooLarge = FormatException(
      'Choose a smaller photo (up to ${maxBytes ~/ 1024} KiB).');
  Uint8List? bytes;
  if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS) {
    try {
      bytes = await const MethodChannel('io.ridersync.mobile/image')
          .invokeMethod<Uint8List>(
              'normalizePhoto', {'path': photo.path, 'maxBytes': maxBytes});
    } on PlatformException catch (error) {
      if (error.code == 'image_too_large') throw tooLarge;
      throw const FormatException(
          'This photo could not be prepared. Choose another photo.');
    } on MissingPluginException {
      throw const FormatException(
          'Photo processing is unavailable. Reopen the app and try again.');
    }
  } else {
    if (await photo.length() > maxBytes) throw tooLarge;
    bytes = await photo.readAsBytes();
  }
  if (bytes == null || bytes.isEmpty) {
    throw const FormatException('Choose a readable photo.');
  }
  if (bytes.length > maxBytes) throw tooLarge;
  return bytes;
}
