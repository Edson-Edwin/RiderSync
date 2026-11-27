import 'dart:io';
import '../../../core/storage/secure_storage.dart';
import '../../../models/contact_phone.dart';
import '../../../models/motorcycle_validation.dart';
import '../../../models/person_name.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../repositories/profile_setup_repository.dart';

final profileSetupProvider =
    StateNotifierProvider.autoDispose<ProfileSetupNotifier, ProfileSetupState>(
        (ref) {
  return ProfileSetupNotifier(ref.watch(profileSetupRepositoryProvider));
});

class ProfileSetupState {
  final int currentStep;
  final bool isLoading;
  final String? errorMessage;

  // Step 1: Personal Info
  final String fullName;
  final String email;
  final String phone;
  final String nationality;
  final String bloodGroup;
  final String gender;
  final String dateOfBirth;
  final String address;
  final File? profilePhoto;

  // Step 2: Vehicle
  final String vehicleMake;
  final String vehicleModel;
  final String vehicleYear;
  final String licensePlate;
  final String engineCc;

  // Step 3: SOS
  final String emergencyName;
  final String emergencyRelationship;
  final String emergencyPhone;

  ProfileSetupState({
    this.currentStep = 0,
    this.isLoading = false,
    this.errorMessage,
    this.fullName = '',
    this.email = '',
    this.phone = '',
    this.nationality = '',
    this.bloodGroup = '',
    this.gender = '',
    this.dateOfBirth = '',
    this.address = '',
    this.profilePhoto,
    this.vehicleMake = '',
    this.vehicleModel = '',
    this.vehicleYear = '',
    this.licensePlate = '',
    this.engineCc = '',
    this.emergencyName = '',
    this.emergencyRelationship = '',
    this.emergencyPhone = '',
  });

  ProfileSetupState copyWith({
    int? currentStep,
    bool? isLoading,
    String? errorMessage,
    String? fullName,
    String? email,
    String? phone,
    String? nationality,
    String? bloodGroup,
    String? gender,
    String? dateOfBirth,
    String? address,
    File? profilePhoto,
    bool removePhoto = false,
    String? vehicleMake,
    String? vehicleModel,
    String? vehicleYear,
    String? licensePlate,
    String? engineCc,
    String? emergencyName,
    String? emergencyRelationship,
    String? emergencyPhone,
  }) {
    return ProfileSetupState(
      currentStep: currentStep ?? this.currentStep,
      isLoading: isLoading ?? this.isLoading,
      errorMessage:
          errorMessage, // Intentionally not coalescing to allow clearing errors

      fullName: fullName ?? this.fullName,
      email: email ?? this.email,
      phone: phone ?? this.phone,
      nationality: nationality ?? this.nationality,
      bloodGroup: bloodGroup ?? this.bloodGroup,
      gender: gender ?? this.gender,
      dateOfBirth: dateOfBirth ?? this.dateOfBirth,
      address: address ?? this.address,
      profilePhoto: removePhoto ? null : profilePhoto ?? this.profilePhoto,

      vehicleMake: vehicleMake ?? this.vehicleMake,
      vehicleModel: vehicleModel ?? this.vehicleModel,
      vehicleYear: vehicleYear ?? this.vehicleYear,
      licensePlate: licensePlate ?? this.licensePlate,
      engineCc: engineCc ?? this.engineCc,

      emergencyName: emergencyName ?? this.emergencyName,
      emergencyRelationship:
          emergencyRelationship ?? this.emergencyRelationship,
      emergencyPhone: emergencyPhone ?? this.emergencyPhone,
    );
  }
}

class ProfileSetupNotifier extends StateNotifier<ProfileSetupState> {
  final ProfileSetupRepository _repository;

  String? _savedContactId;

  ProfileSetupNotifier(this._repository) : super(ProfileSetupState());

  void selectPhoto(File? photo) {
    _checkAccount();
    state = state.copyWith(profilePhoto: photo, removePhoto: photo == null);
  }

  void updateField({
    String? fullName,
    String? email,
    String? phone,
    String? nationality,
    String? bloodGroup,
    String? gender,
    String? dateOfBirth,
    String? address,
    String? vehicleMake,
    String? vehicleModel,
    String? vehicleYear,
    String? licensePlate,
    String? engineCc,
    String? emergencyName,
    String? emergencyRelationship,
    String? emergencyPhone,
  }) {
    state = state.copyWith(
      fullName: fullName,
      email: email,
      phone: phone,
      nationality: nationality,
      bloodGroup: bloodGroup,
      gender: gender,
      dateOfBirth: dateOfBirth,
      address: address,
      vehicleMake: vehicleMake,
      vehicleModel: vehicleModel,
      vehicleYear: vehicleYear,
      licensePlate: licensePlate,
      engineCc: engineCc,
      emergencyName: emergencyName,
      emergencyRelationship: emergencyRelationship,
      emergencyPhone: emergencyPhone,
    );
  }

  void nextStep() {
    if (state.currentStep < 2) {
      state = state.copyWith(currentStep: state.currentStep + 1);
    }
  }

  void previousStep() {
    if (state.currentStep > 0) {
      state = state.copyWith(currentStep: state.currentStep - 1);
    }
  }

  final _account = SecureStorage.sessionGeneration;
  void _checkAccount() {
    if (_account != SecureStorage.sessionGeneration || !mounted) {
      throw StateError('Reopen setup with your current account.');
    }
  }

  Future<void> submitProfile() async {
    _checkAccount();
    state = state.copyWith(isLoading: true, errorMessage: null);

    try {
      final error = personNameError(state.fullName) ??
          modelYearError(state.vehicleYear) ??
          engineSizeError(state.engineCc);
      if (error != null) throw FormatException(error);
      final phone = normalizedPhone(state.phone);
      final emergencyPhone = normalizedPhone(state.emergencyPhone);
      if (phone == null || emergencyPhone == null) {
        throw const FormatException(invalidPhone);
      }
      String? photoUrl;
      if (state.profilePhoto != null) {
        photoUrl = await _repository.uploadProfilePhoto(state.profilePhoto!);
      }

      // 1. Submit Personal Info
      _checkAccount();
      await _repository.updatePersonalInfo({
        'full_name': normalizePersonName(state.fullName),
        'email': state.email,
        'phone_number': phone,
        'nationality': state.nationality,
        'blood_group': state.bloodGroup,
        'gender': state.gender,
        'date_of_birth': state.dateOfBirth,
        'address': state.address,
        if (photoUrl != null) 'avatar_url': photoUrl,
      });

      // Check contact uniqueness before creating a bike. If the bike save fails,
      // the next attempt edits the contact we have already created.
      _checkAccount();
      _savedContactId = await _repository.saveEmergencyContact({
        'name': state.emergencyName,
        'relationship': state.emergencyRelationship,
        'phone_number': emergencyPhone,
      }, id: _savedContactId);

      _checkAccount();
      await _repository.addMotorcycle({
        'make': state.vehicleMake,
        'model': state.vehicleModel,
        'year': int.tryParse(state.vehicleYear.trim(), radix: 10),
        'license_plate': state.licensePlate,
        'engine_cc': int.tryParse(state.engineCc.trim(), radix: 10),
        'is_primary': true,
      });

      _checkAccount();
      _savedContactId = null;
      state = state.copyWith(isLoading: false);
    } catch (e) {
      _checkAccount();
      state = state.copyWith(
        isLoading: false,
        errorMessage: e
            .toString()
            .replaceAll('Exception: ', '')
            .replaceAll('ServerException: ', ''),
      );
      rethrow;
    }
  }
}
