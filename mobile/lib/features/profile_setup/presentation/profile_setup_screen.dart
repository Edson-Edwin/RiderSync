import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../domain/profile_setup_provider.dart';
import 'widgets/profile_setup_scaffold.dart';
import 'widgets/step_indicator.dart';
import 'steps/personal_info_step.dart';
import 'steps/vehicle_step.dart';
import 'steps/sos_step.dart';
import '../../auth/presentation/widgets/primary_auth_button.dart';

class ProfileSetupScreen extends ConsumerStatefulWidget {
  final VoidCallback onComplete;

  const ProfileSetupScreen({super.key, required this.onComplete});

  @override
  ConsumerState<ProfileSetupScreen> createState() => _ProfileSetupScreenState();
}

class _ProfileSetupScreenState extends ConsumerState<ProfileSetupScreen> {
  final PageController _pageController = PageController();

  final _formKeyStep1 = GlobalKey<FormState>();
  final _formKeyStep2 = GlobalKey<FormState>();
  final _formKeyStep3 = GlobalKey<FormState>();

  @override
  void dispose() {
    _pageController.dispose();
    super.dispose();
  }

  void _handleNext() async {
    final state = ref.read(profileSetupProvider);

    // Validate current step before proceeding
    bool isValid = false;
    if (state.currentStep == 0) {
      isValid = _formKeyStep1.currentState?.validate() ?? false;
      if (isValid && state.nationality.isEmpty) {
        _showError('Please select your nationality');
        return;
      }
      if (isValid && state.bloodGroup.isEmpty) {
        _showError('Please select your blood group');
        return;
      }
      if (isValid && state.gender.isEmpty) {
        _showError('Please select your gender');
        return;
      }
      if (isValid && state.dateOfBirth.isEmpty) {
        _showError('Please enter your date of birth');
        return;
      }
    } else if (state.currentStep == 1) {
      isValid = _formKeyStep2.currentState?.validate() ?? false;
      if (isValid && state.vehicleMake.isEmpty) {
        _showError('Please select vehicle brand');
        return;
      }
      if (isValid && state.vehicleModel.isEmpty) {
        _showError('Please select vehicle model');
        return;
      }
      if (isValid && state.vehicleYear.isEmpty) {
        _showError('Please select vehicle year');
        return;
      }
    } else if (state.currentStep == 2) {
      isValid = _formKeyStep3.currentState?.validate() ?? false;
      if (isValid && state.emergencyRelationship.isEmpty) {
        _showError('Please select emergency relationship');
        return;
      }
    }

    if (!isValid) return;

    if (state.currentStep < 2) {
      ref.read(profileSetupProvider.notifier).nextStep();
      _pageController.nextPage(
        duration: const Duration(milliseconds: 300),
        curve: Curves.easeInOut,
      );
    } else {
      // Final submission
      try {
        await ref.read(profileSetupProvider.notifier).submitProfile();
        // Success
        _showSuccessAndComplete();
      } catch (e) {
        _showError(
            ref.read(profileSetupProvider).errorMessage ?? 'An error occurred');
      }
    }
  }

  void _showError(String message) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: Colors.red.shade800,
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  void _showSuccessAndComplete() {
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (context) {
        return AlertDialog(
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.check_circle, color: Colors.green, size: 64),
              const SizedBox(height: 24),
              const Text(
                'You\'re all set.',
                style: TextStyle(fontSize: 24, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 8),
              Text(
                'Your RiderSync profile is ready.',
                style: TextStyle(fontSize: 15, color: Colors.grey.shade600),
              ),
              const SizedBox(height: 32),
              PrimaryAuthButton(
                text: 'Start Riding →',
                onPressed: () {
                  Navigator.pop(context); // Close dialog
                  widget.onComplete(); // Advance to main app
                },
              ),
            ],
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(profileSetupProvider);

    String title;
    String subtitle;

    if (state.currentStep == 0) {
      title = 'Personal Information';
      subtitle =
          'Tell us a bit about yourself.\nThis helps us create a better experience for you and your riding community.';
    } else if (state.currentStep == 1) {
      title = 'Your Motorcycle';
      subtitle = 'Tell us about the bike you ride.';
    } else {
      title = 'Emergency & SOS';
      subtitle = 'Set up your emergency information before your first ride.';
    }

    return PopScope(
      canPop: state.currentStep == 0,
      onPopInvokedWithResult: (didPop, result) {
        if (didPop) return;
        if (state.currentStep > 0) {
          ref.read(profileSetupProvider.notifier).previousStep();
          _pageController.previousPage(
            duration: const Duration(milliseconds: 300),
            curve: Curves.easeInOut,
          );
          return;
        }
      },
      child: ProfileSetupScaffold(
        title: title,
        subtitle: subtitle,
        stepIndicator:
            StepIndicator(currentStep: state.currentStep, totalSteps: 3),
        bottomAction: PrimaryAuthButton(
          text: state.currentStep == 2 ? 'Finish Setup' : 'Continue →',
          isLoading: state.isLoading,
          onPressed: _handleNext,
        ),
        child: SizedBox(
          height: MediaQuery.of(context).size.height *
              0.7, // Provide bounded height for PageView inside scroll view
          child: PageView(
            controller: _pageController,
            physics: const NeverScrollableScrollPhysics(), // Disable swipe
            children: [
              PersonalInfoStep(formKey: _formKeyStep1),
              VehicleStep(formKey: _formKeyStep2),
              SosStep(formKey: _formKeyStep3),
            ],
          ),
        ),
      ),
    );
  }
}
