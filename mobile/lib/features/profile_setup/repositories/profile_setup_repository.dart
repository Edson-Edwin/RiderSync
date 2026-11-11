import 'dart:io';
import 'package:image_picker/image_picker.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../../core/network/api_client.dart';
import '../../../../services/media_service.dart';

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

  Future<String> uploadProfilePhoto(File imageFile) =>
      MediaService.upload(XFile(imageFile.path));
}
