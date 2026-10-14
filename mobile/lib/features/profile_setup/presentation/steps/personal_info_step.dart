import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../domain/profile_setup_provider.dart';
import '../widgets/photo_picker.dart';
import '../widgets/profile_select_field.dart';
import '../widgets/searchable_bottom_sheet.dart';
import '../widgets/date_picker_field.dart';
import '../../../auth/presentation/widgets/auth_text_field.dart';

class PersonalInfoStep extends ConsumerStatefulWidget {
  final GlobalKey<FormState> formKey;

  const PersonalInfoStep({super.key, required this.formKey});

  @override
  ConsumerState<PersonalInfoStep> createState() => _PersonalInfoStepState();
}

class _PersonalInfoStepState extends ConsumerState<PersonalInfoStep> {
  final _nameController = TextEditingController();
  final _emailController = TextEditingController();
  final _phoneController = TextEditingController();
  final _addressController = TextEditingController();

  @override
  void initState() {
    super.initState();
    final state = ref.read(profileSetupProvider);
    _nameController.text = state.fullName;
    _emailController.text = state.email;
    _phoneController.text = state.phone;
    _addressController.text = state.address;

    _nameController.addListener(() => ref
        .read(profileSetupProvider.notifier)
        .updateField(fullName: _nameController.text));
    _emailController.addListener(() => ref
        .read(profileSetupProvider.notifier)
        .updateField(email: _emailController.text));
    _phoneController.addListener(() => ref
        .read(profileSetupProvider.notifier)
        .updateField(phone: _phoneController.text));
    _addressController.addListener(() => ref
        .read(profileSetupProvider.notifier)
        .updateField(address: _addressController.text));
  }

  @override
  void dispose() {
    _nameController.dispose();
    _emailController.dispose();
    _phoneController.dispose();
    _addressController.dispose();
    super.dispose();
  }

  Future<void> _selectDate() async {
    final DateTime? picked = await showDatePicker(
      context: context,
      initialDate: DateTime(2000),
      firstDate: DateTime(1900),
      lastDate: DateTime.now(),
      builder: (context, child) {
        return Theme(
          data: ThemeData.light().copyWith(
            primaryColor: Colors.black,
            colorScheme: const ColorScheme.light(primary: Colors.black),
            buttonTheme:
                const ButtonThemeData(textTheme: ButtonTextTheme.primary),
          ),
          child: child!,
        );
      },
    );
    if (picked != null) {
      final formatted =
          "${picked.day.toString().padLeft(2, '0')} / ${picked.month.toString().padLeft(2, '0')} / ${picked.year}";
      ref
          .read(profileSetupProvider.notifier)
          .updateField(dateOfBirth: formatted);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(profileSetupProvider);

    return Form(
      key: widget.formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PhotoPicker(
            initialImage: state.profilePhoto,
            onImageSelected: (file) {
              ref
                  .read(profileSetupProvider.notifier)
                  .updateField(profilePhoto: file);
            },
          ),
          const SizedBox(height: 32),
          AuthTextField(
            controller: _nameController,
            label: 'Full Name *',
            hint: 'Enter your full name',
            prefixIcon: Icons.person_outline,
            validator: (val) =>
                val == null || val.isEmpty ? 'Enter your full name' : null,
          ),
          const SizedBox(height: 20),
          AuthTextField(
            controller: _emailController,
            label: 'Email *',
            hint: 'Enter your email address',
            prefixIcon: Icons.email_outlined,
            keyboardType: TextInputType.emailAddress,
            validator: (val) => val == null || val.isEmpty
                ? 'Enter a valid email address'
                : null,
          ),
          const SizedBox(height: 20),
          AuthTextField(
            controller: _phoneController,
            label: 'Phone Number *',
            hint: 'e.g. 98765 43210',
            prefixIcon: Icons.phone_outlined,
            keyboardType: TextInputType.phone,
            validator: (val) => val == null || val.isEmpty
                ? 'Enter a valid phone number'
                : null,
          ),
          const SizedBox(height: 20),
          ProfileSelectField(
            label: 'Nationality *',
            hint: 'Select nationality',
            value: state.nationality,
            prefixIcon: Icons.language_outlined,
            onTap: () {
              SearchableBottomSheet.show(
                context: context,
                title: 'Nationality',
                items: const [
                  'United States',
                  'India',
                  'United Kingdom',
                  'Canada',
                  'Australia'
                ],
                selectedItem: state.nationality,
                onSelected: (val) => ref
                    .read(profileSetupProvider.notifier)
                    .updateField(nationality: val),
              );
            },
          ),
          const SizedBox(height: 20),
          ProfileSelectField(
            label: 'Blood Group *',
            hint: 'Select blood group',
            value: state.bloodGroup,
            prefixIcon: Icons.water_drop_outlined,
            onTap: () {
              SearchableBottomSheet.show(
                context: context,
                title: 'Blood Group',
                items: const ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
                selectedItem: state.bloodGroup,
                onSelected: (val) => ref
                    .read(profileSetupProvider.notifier)
                    .updateField(bloodGroup: val),
              );
            },
          ),
          const SizedBox(height: 20),
          ProfileSelectField(
            label: 'Gender *',
            hint: 'Select gender',
            value: state.gender,
            prefixIcon: Icons.transgender_outlined,
            onTap: () {
              SearchableBottomSheet.show(
                context: context,
                title: 'Gender',
                items: const ['Male', 'Female', 'Other', 'Prefer not to say'],
                selectedItem: state.gender,
                onSelected: (val) => ref
                    .read(profileSetupProvider.notifier)
                    .updateField(gender: val),
              );
            },
          ),
          const SizedBox(height: 20),
          DatePickerField(
            label: 'Date of Birth *',
            hint: 'dd / mm / yyyy',
            value: state.dateOfBirth,
            onTap: _selectDate,
          ),
          const SizedBox(height: 20),
          AuthTextField(
            controller: _addressController,
            label: 'Address *',
            hint: 'Your full residential address',
            prefixIcon: Icons.location_on_outlined,
            maxLines: 3,
            validator: (val) =>
                val == null || val.isEmpty ? 'Enter your address' : null,
          ),
          const SizedBox(height: 48), // Bottom padding
        ],
      ),
    );
  }
}
