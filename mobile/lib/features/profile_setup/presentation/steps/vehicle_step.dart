import 'package:flutter/material.dart';
import '../../../../models/motorcycle_validation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../domain/profile_setup_provider.dart';
import '../widgets/profile_select_field.dart';
import '../widgets/searchable_bottom_sheet.dart';
import '../../../auth/presentation/widgets/auth_text_field.dart';

class VehicleStep extends ConsumerStatefulWidget {
  final GlobalKey<FormState> formKey;

  const VehicleStep({super.key, required this.formKey});

  @override
  ConsumerState<VehicleStep> createState() => _VehicleStepState();
}

class _VehicleStepState extends ConsumerState<VehicleStep> {
  final _yearController = TextEditingController();
  final _plateController = TextEditingController();
  final _engineController = TextEditingController();

  @override
  void initState() {
    super.initState();
    final state = ref.read(profileSetupProvider);
    _yearController.text = state.vehicleYear;
    _yearController.addListener(() => ref
        .read(profileSetupProvider.notifier)
        .updateField(vehicleYear: _yearController.text));
    _plateController.text = state.licensePlate;
    _engineController.text = state.engineCc;

    _plateController.addListener(() => ref
        .read(profileSetupProvider.notifier)
        .updateField(licensePlate: _plateController.text));
    _engineController.addListener(() => ref
        .read(profileSetupProvider.notifier)
        .updateField(engineCc: _engineController.text));
  }

  @override
  void dispose() {
    _yearController.dispose();
    _plateController.dispose();
    _engineController.dispose();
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
          ProfileSelectField(
            label: 'Brand *',
            hint: 'Select motorcycle brand',
            value: state.vehicleMake,
            prefixIcon: Icons.two_wheeler_outlined,
            onTap: () {
              SearchableBottomSheet.show(
                context: context,
                title: 'Brand',
                items: const [
                  'KTM',
                  'Honda',
                  'Yamaha',
                  'Ducati',
                  'BMW',
                  'Kawasaki',
                  'Suzuki',
                  'Triumph',
                  'Royal Enfield'
                ],
                selectedItem: state.vehicleMake,
                onSelected: (val) => ref
                    .read(profileSetupProvider.notifier)
                    .updateField(vehicleMake: val),
              );
            },
          ),
          const SizedBox(height: 20),
          ProfileSelectField(
            label: 'Model *',
            hint: 'Select motorcycle model',
            value: state.vehicleModel,
            prefixIcon: Icons.speed_outlined,
            onTap: () {
              SearchableBottomSheet.show(
                context: context,
                title: 'Model',
                items: const [
                  '390 Adventure',
                  'Duke 390',
                  'CBR650R',
                  'R15',
                  'Panigale V4',
                  'GS 1250',
                  'Ninja 400',
                  'Hayabusa',
                  'Tiger 900',
                  'Himalayan'
                ],
                selectedItem: state.vehicleModel,
                onSelected: (val) => ref
                    .read(profileSetupProvider.notifier)
                    .updateField(vehicleModel: val),
              );
            },
          ),
          const SizedBox(height: 20),
          AuthTextField(
            controller: _yearController,
            label: 'Model year (optional)',
            hint: 'e.g. 1980',
            prefixIcon: Icons.calendar_month_outlined,
            keyboardType: TextInputType.number,
            validator: modelYearError,
          ),
          const SizedBox(height: 20),
          AuthTextField(
            controller: _engineController,
            label: 'Engine size (cc) (optional)',
            hint: 'Leave blank for an electric motorcycle',
            prefixIcon: Icons.settings_outlined,
            keyboardType: TextInputType.number,
            validator: engineSizeError,
          ),
          const SizedBox(height: 20),
          AuthTextField(
            controller: _plateController,
            label: 'Registration Number *',
            hint: 'Enter license plate',
            prefixIcon: Icons.badge_outlined,
            validator: (val) =>
                val == null || val.isEmpty ? 'Enter registration number' : null,
          ),
          const SizedBox(height: 48),
        ],
      ),
    );
  }
}
