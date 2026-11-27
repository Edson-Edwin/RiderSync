import 'package:flutter/material.dart';
import '../domain/password_policy.dart';
import '../../../core/network/api_client.dart';
import '../../../widgets/app_ui.dart';
import 'widgets/auth_scaffold.dart';

class PasswordResetScreen extends StatefulWidget {
  const PasswordResetScreen({super.key});
  @override
  State<PasswordResetScreen> createState() => _PasswordResetScreenState();
}

class _PasswordResetScreenState extends State<PasswordResetScreen> {
  final _email = TextEditingController(),
      _token = TextEditingController(),
      _password = TextEditingController();
  final _form = GlobalKey<FormState>();
  bool _sent = false, _busy = false;
  String? _error;
  @override
  void dispose() {
    _email.dispose();
    _token.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy || !_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (!_sent) {
        await ApiClient.post('/auth/password-reset-request',
            requiresAuth: false, body: {'email': _email.text.trim()});
        if (mounted) setState(() => _sent = true);
      } else {
        await ApiClient.post('/auth/password-reset-confirm',
            requiresAuth: false,
            body: {
              'token': _token.text.trim(),
              'new_password': _password.text
            });
        if (mounted) {
          showMessage(
              context, 'Password updated. Sign in with your new password.');
          Navigator.pop(context);
        }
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
            Text('Let’s get you\nback on the road.',
                style: Theme.of(context).textTheme.displaySmall),
            const SizedBox(height: 18),
            Text(_sent
                ? 'If your email is registered, reset instructions have been sent. Paste the token from your reset link below.'
                : 'We’ll email instructions to reset your password.'),
            const SizedBox(height: 24),
            if (!_sent)
              TextFormField(
                  controller: _email,
                  autofillHints: const [AutofillHints.email],
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(labelText: 'Email address'),
                  validator: (s) =>
                      s?.contains('@') == true ? null : 'Enter a valid email')
            else ...[
              TextFormField(
                  controller: _token,
                  autocorrect: false,
                  enableSuggestions: false,
                  decoration: const InputDecoration(labelText: 'Reset token'),
                  validator: (s) => s == null || s.trim().isEmpty
                      ? 'Paste your reset token'
                      : null),
              const SizedBox(height: 16),
              TextFormField(
                  controller: _password,
                  autofillHints: const [AutofillHints.newPassword],
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'New password'),
                  validator: passwordPolicyError)
            ],
            if (_error != null)
              Padding(
                  padding: const EdgeInsets.symmetric(vertical: 16),
                  child: Text(_error!,
                      style: TextStyle(
                          color: Theme.of(context).colorScheme.error))),
            const SizedBox(height: 24),
            FilledButton(
                onPressed: _busy ? null : _submit,
                child: Text(_busy
                    ? 'Please wait…'
                    : _sent
                        ? 'Reset password'
                        : 'Send reset instructions')),
            TextButton(
                onPressed: _busy ? null : () => Navigator.pop(context),
                child: const Text('Back to sign in'))
          ])));
}
