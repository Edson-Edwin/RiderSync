import '../core/errors/exceptions.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';
import '../core/network/api_client.dart';
import '../core/storage/secure_storage.dart';

class MediaService {
  static Future<String?> pickAndUpload() async {
    final account = SecureStorage.sessionGeneration;
    final image = await ImagePicker().pickImage(
        source: ImageSource.gallery,
        maxWidth: 1280,
        maxHeight: 1280,
        imageQuality: 80);
    if (image == null) return null;
    return upload(image, generation: account);
  }

  static Future<String> upload(XFile image, {int? generation}) async {
    final account = generation ?? SecureStorage.sessionGeneration;
    void check() {
      if (account != SecureStorage.sessionGeneration) {
        throw UnauthorizedException('The signed-in account changed.');
      }
    }

    check();
    if (await image.length() > 5 * 1024 * 1024) {
      throw Exception('Choose an image smaller than 5 MB.');
    }
    final bytes = await image.readAsBytes();
    Future<http.Response> send() async {
      final request = http.MultipartRequest(
          'POST', Uri.parse('${ApiClient.baseUrl}/media/upload'));
      final token = await SecureStorage.getAccessToken();
      check();
      request.headers['Authorization'] = 'Bearer $token';
      request.files.add(
          http.MultipartFile.fromBytes('file', bytes, filename: image.name));
      return http.Response.fromStream(await ApiClient.client.send(request))
          .timeout(const Duration(seconds: 20));
    }

    var response = await send().timeout(const Duration(seconds: 20));
    check();
    if (response.statusCode == 401 && await ApiClient.refreshSession()) {
      response = await send().timeout(const Duration(seconds: 20));
    }
    check();
    final data = ApiClient.processResponseDirect(response);
    final url = imageUrl(data is Map ? data['url'] as String? : null);
    if (url == null) {
      throw Exception(
          'The upload did not return a valid image URL. Please try again.');
    }
    return url;
  }

  static String? imageUrl(String? path) {
    if (path == null || path.isEmpty) return null;
    final uri = Uri.tryParse(path);
    if (uri == null) return null;
    final resolved =
        uri.hasScheme ? uri : Uri.parse(ApiClient.baseUrl).resolveUri(uri);
    return ['https', 'http'].contains(resolved.scheme) &&
            resolved.host.isNotEmpty
        ? resolved.toString()
        : null;
  }
}
