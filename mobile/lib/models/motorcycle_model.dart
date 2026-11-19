class MotorcycleModel {
  final String id;
  final String make;
  final String model;
  final int? year;
  final String? licensePlate;
  final String? color;
  final int? engineCc;
  final String? ownerName;
  final bool isPrimary;

  MotorcycleModel({
    required this.id,
    required this.make,
    required this.model,
    this.year,
    this.licensePlate,
    this.color,
    this.engineCc,
    this.ownerName,
    this.isPrimary = false,
  });

  factory MotorcycleModel.fromJson(Map<String, dynamic> json) {
    return MotorcycleModel(
      id: json['id']?.toString() ?? '',
      make: json['make'] ?? '',
      model: json['model'] ?? '',
      year: json['year'],
      licensePlate: json['license_plate'],
      color: json['color'],
      engineCc: json['displacement_cc'] ?? json['engine_cc'],
      ownerName: json['owner_name'],
      isPrimary: json['is_primary'] ?? false,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'make': make,
      'model': model,
      'year': year,
      'license_plate': licensePlate,
      'color': color,
      'engine_cc': engineCc,
      'owner_name': ownerName,
      'is_primary': isPrimary,
    };
  }
}
