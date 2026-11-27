import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/core/errors/exceptions.dart';
import 'package:roadsync_mobile/features/profile_setup/domain/profile_setup_provider.dart';
import 'package:roadsync_mobile/features/profile_setup/repositories/profile_setup_repository.dart';

class _Repository extends ProfileSetupRepository {
  int profiles = 0;
  int bikes = 0;
  bool duplicate = true;
  final contactIds = <String?>[];

  @override
  Future<void> updatePersonalInfo(Map<String, dynamic> data) async {
    profiles++;
    expect(data.containsKey('avatar_url'), isFalse);
    expect(data['phone_number'], '+919876543210');
    expect(data['full_name'], 'കാവ്യ');
  }

  @override
  Future<String> saveEmergencyContact(Map<String, dynamic> data,
      {String? id}) async {
    contactIds.add(id);
    if (duplicate) throw ServerException('Duplicate contact', 409);
    expect(data['phone_number'], '+442079460958');
    return 'contact-id';
  }

  @override
  Future<void> addMotorcycle(Map<String, dynamic> data) async {
    if (++bikes == 1) throw NetworkException('Bike request failed');
  }
}

void main() {
  test(
      'setup validates both numbers before writing and retries a contact conflict without duplicating a bike',
      () async {
    final api = _Repository();
    final setup = ProfileSetupNotifier(api);
    setup.selectPhoto(File('withdrawn-photo.jpg'));
    setup.selectPhoto(null);
    expect(setup.state.profilePhoto, isNull);
    setup.updateField(
        fullName: '\u00a0കാവ്യ ',
        phone: '98765 43210',
        emergencyName: 'Friend',
        emergencyPhone: 'incomplete');
    await expectLater(setup.submitProfile(), throwsFormatException);
    expect(api.profiles, 0);
    expect(api.contactIds, isEmpty);
    setup.updateField(emergencyPhone: '+44 20 7946 0958');
    await expectLater(setup.submitProfile(), throwsA(isA<ServerException>()));
    expect(api.bikes, 0);
    expect(setup.state.emergencyName, 'Friend');
    api.duplicate = false;
    await expectLater(setup.submitProfile(), throwsA(isA<NetworkException>()));
    await setup.submitProfile();
    expect(api.contactIds, [null, null, 'contact-id']);
    setup.dispose();
  });
}
