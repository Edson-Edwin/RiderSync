import 'dart:io';
import 'package:image_picker/image_picker.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/network/api_client.dart';
import '../../../services/media_service.dart';

final profileSetupRepositoryProvider =
    Provider<ProfileSetupRepository>((ref) => ProfileSetupRepository());

class ProfileSetupRepository {
  Future<void> updatePersonalInfo(Map<String, dynamic> data) async {
    await ApiClient.patch('/users/me', body: data);
  }

  Future<void> addMotorcycle(Map<String, dynamic> data) async {
    await ApiClient.post('/users/me/motorcycles', body: data);
  }

  Future<String> saveEmergencyContact(Map<String, dynamic> data,
      {String? id}) async {
    const path = '/users/me/emergency-contacts';
    if (id != null) {
      await ApiClient.put('$path/${Uri.encodeComponent(id)}', body: data);
      return id;
    }
    final created = await ApiClient.post(path, body: data);
    return created['id'] as String;
  }

  Future<String> uploadProfilePhoto(File imageFile) =>
      MediaService.upload(XFile(imageFile.path));
}
