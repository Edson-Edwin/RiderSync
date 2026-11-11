import 'package:flutter/material.dart';
import '../domain/password_policy.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../domain/auth_provider.dart';
import '../../../widgets/app_ui.dart';
import '../../../theme/app_theme.dart';
import 'widgets/auth_scaffold.dart';
import 'otp_verification_screen.dart';

class SignUpScreen extends ConsumerStatefulWidget {
  final VoidCallback onAuthSuccess;
  const SignUpScreen({super.key, required this.onAuthSuccess});
  @override
  ConsumerState<SignUpScreen> createState() => _SignUpScreenState();
}

class _SignUpScreenState extends ConsumerState<SignUpScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController(),
      _email = TextEditingController(),
      _password = TextEditingController();
  bool _busy = false, _obscure = true;
  String? _error;
  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _register() async {
    if (_busy || !_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(authStateProvider.notifier).register(
          email: _email.text.trim(),
          password: _password.text,
          fullName: _name.text.trim(),
          username: _email.text.trim());
      if (mounted) {
        Navigator.push(
            context,
            MaterialPageRoute(
                builder: (_) => OtpVerificationScreen(
                    email: _email.text.trim(),
                    onAuthSuccess: widget.onAuthSuccess)));
      }
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => AuthScaffold(
      child: Form(
          key: _form,
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('Find your people.',
                style: Theme.of(context).textTheme.displaySmall),
            const SizedBox(height: 8),
            const Text('Create an account. Make the road your own.',
                style: TextStyle(color: AppTheme.muted)),
            const SizedBox(height: 24),
            TextFormField(
                controller: _name,
                textCapitalization: TextCapitalization.words,
                autofillHints: const [AutofillHints.name],
                decoration: const InputDecoration(labelText: 'Full name'),
                validator: (s) => s == null || s.trim().length < 2
                    ? 'Enter your name'
                    : null),
            const SizedBox(height: 16),
            TextFormField(
                controller: _email,
                keyboardType: TextInputType.emailAddress,
                autofillHints: const [AutofillHints.email],
                decoration: const InputDecoration(labelText: 'Email address'),
                validator: (s) =>
                    s?.contains('@') == true ? null : 'Enter a valid email'),
            const SizedBox(height: 16),
            TextFormField(
                controller: _password,
                obscureText: _obscure,
                autofillHints: const [AutofillHints.newPassword],
                decoration: InputDecoration(
                    labelText: 'Password',
                    helperText: 'At least 6 characters; up to 72 UTF-8 bytes',
                    helperMaxLines: 2,
                    suffixIcon: IconButton(
                        tooltip: 'Toggle password visibility',
                        onPressed: () => setState(() => _obscure = !_obscure),
                        icon: Icon(_obscure
                            ? Icons.visibility_outlined
                            : Icons.visibility_off_outlined))),
                validator: passwordPolicyError),
            const SizedBox(height: 24),
            if (_error != null)
              Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: Text(_error!,
                      style: const TextStyle(color: AppTheme.accentCrimson))),
            FilledButton(
                onPressed: _busy ? null : _register,
                child: Text(_busy ? 'Creating account…' : 'Create account')),
            const SizedBox(height: 12),
            TextButton(
                onPressed: _busy ? null : () => Navigator.pop(context),
                child: const Text('Already a rider? Sign in')),
          ])));
}
