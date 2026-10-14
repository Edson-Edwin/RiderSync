import 'dart:io';
import 'package:http/http.dart' as http;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../../core/network/api_client.dart';
import '../../../../core/storage/secure_storage.dart';

final profileSetupRepositoryProvider =
    Provider<ProfileSetupRepository>((ref) => ProfileSetupRepository());

class ProfileSetupRepository {
  Future<void> updatePersonalInfo(Map<String, dynamic> data) async {
    await ApiClient.patch('/users/me', body: data);
  }

  Future<void> addMotorcycle(Map<String, dynamic> data) async {
    await ApiClient.post('/users/me/motorcycles', body: data);
  }

  Future<void> addEmergencyContact(Map<String, dynamic> data) async {
    await ApiClient.post('/users/me/emergency-contacts', body: data);
  }

  Future<String> uploadProfilePhoto(File imageFile) async {
    final token = await SecureStorage.getAccessToken();
    if (token == null || token.isEmpty) {
      throw Exception('Unauthorized');
    }

    var request = http.MultipartRequest(
      'POST',
      Uri.parse('${ApiClient.baseUrl}/media/upload'),
    );
    request.headers['Authorization'] = 'Bearer $token';
    request.files
        .add(await http.MultipartFile.fromPath('file', imageFile.path));

    final streamedResponse = await request.send();
    final response = await http.Response.fromStream(streamedResponse);

    if (response.statusCode >= 200 && response.statusCode < 300) {
      final jsonResponse = ApiClient.processResponseDirect(response);
      return jsonResponse['url'] as String;
    } else {
      throw Exception('Failed to upload image: ${response.statusCode}');
    }
  }
}
