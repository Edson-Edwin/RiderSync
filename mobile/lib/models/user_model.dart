class UserModel {
  final String id;
  final String email;
  final String? fullName;
  final String? phoneNumber;
  final bool isActive;
  final String? nationality;
  final String? bloodGroup;
  final String? gender;
  final String? dateOfBirth;
  final String? address;
  final String? profilePhotoUrl;

  UserModel({
    required this.id,
    required this.email,
    this.fullName,
    this.phoneNumber,
    this.isActive = true,
    this.nationality,
    this.bloodGroup,
    this.gender,
    this.dateOfBirth,
    this.address,
    this.profilePhotoUrl,
  });

  factory UserModel.fromJson(Map<String, dynamic> json) {
    return UserModel(
      id: json['id']?.toString() ?? '',
      email: json['email'] ?? '',
      fullName: json['full_name'],
      phoneNumber: json['phone_number'],
      isActive: json['is_active'] ?? true,
      nationality: json['nationality'],
      bloodGroup: json['blood_group'],
      gender: json['gender'],
      dateOfBirth: json['date_of_birth'],
      address: json['address'],
      profilePhotoUrl: json['avatar_url'] ?? json['profile_photo_url'],
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'email': email,
      'full_name': fullName,
      'phone_number': phoneNumber,
      'is_active': isActive,
      'nationality': nationality,
      'blood_group': bloodGroup,
      'gender': gender,
      'date_of_birth': dateOfBirth,
      'address': address,
      'profile_photo_url': profilePhotoUrl,
    };
  }
}
