import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../domain/profile_setup_provider.dart';
import '../widgets/profile_select_field.dart';
import '../widgets/searchable_bottom_sheet.dart';
import '../../../auth/presentation/widgets/auth_text_field.dart';

class SosStep extends ConsumerStatefulWidget {
  final GlobalKey<FormState> formKey;

  const SosStep({super.key, required this.formKey});

  @override
  ConsumerState<SosStep> createState() => _SosStepState();
}

class _SosStepState extends ConsumerState<SosStep> {
  final _nameController = TextEditingController();
  final _phoneController = TextEditingController();

  @override
  void initState() {
    super.initState();
    final state = ref.read(profileSetupProvider);
    _nameController.text = state.emergencyName;
    _phoneController.text = state.emergencyPhone;

    _nameController.addListener(() => ref
        .read(profileSetupProvider.notifier)
        .updateField(emergencyName: _nameController.text));
    _phoneController.addListener(() => ref
        .read(profileSetupProvider.notifier)
        .updateField(emergencyPhone: _phoneController.text));
  }

  @override
  void dispose() {
    _nameController.dispose();
    _phoneController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(profileSetupProvider);

    return Form(
      key: widget.formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: Colors.blueGrey.shade50,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: Colors.blueGrey.shade200),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.info_outline,
                    color: Colors.blueGrey.shade700, size: 20),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    'Save someone you can call manually from Safety contacts. You can also copy your location there and send it yourself. RiderSync does not detect crashes or automatically alert contacts or emergency services.',
                    style: TextStyle(
                      color: Colors.blueGrey.shade800,
                      fontSize: 13,
                      height: 1.4,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 32),
          AuthTextField(
            controller: _nameController,
            label: 'Contact Name *',
            hint: 'Enter emergency contact name',
            prefixIcon: Icons.person_outline,
            validator: (val) =>
                val == null || val.isEmpty ? 'Enter contact name' : null,
          ),
          const SizedBox(height: 20),
          ProfileSelectField(
            label: 'Relationship *',
            hint: 'Select relationship',
            value: state.emergencyRelationship,
            prefixIcon: Icons.family_restroom_outlined,
            onTap: () {
              SearchableBottomSheet.show(
                context: context,
                title: 'Relationship',
                items: const [
                  'Spouse',
                  'Parent',
                  'Sibling',
                  'Friend',
                  'Partner',
                  'Other'
                ],
                selectedItem: state.emergencyRelationship,
                onSelected: (val) => ref
                    .read(profileSetupProvider.notifier)
                    .updateField(emergencyRelationship: val),
              );
            },
          ),
          const SizedBox(height: 20),
          AuthTextField(
            controller: _phoneController,
            label: 'Phone Number *',
            hint: 'e.g. 98765 43210',
            prefixIcon: Icons.phone_outlined,
            keyboardType: TextInputType.phone,
            validator: (val) =>
                val == null || val.isEmpty ? 'Enter valid phone number' : null,
          ),
          const SizedBox(height: 48),
        ],
      ),
    );
  }
}
