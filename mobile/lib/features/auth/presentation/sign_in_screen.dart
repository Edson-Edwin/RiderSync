import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../domain/auth_provider.dart';
import '../../../widgets/app_ui.dart';
import '../../../theme/app_theme.dart';
import 'widgets/auth_scaffold.dart';
import 'sign_up_screen.dart';
import 'password_reset_screen.dart';

class SignInScreen extends ConsumerStatefulWidget {
  final VoidCallback onAuthSuccess;
  const SignInScreen({super.key, required this.onAuthSuccess});
  @override
  ConsumerState<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends ConsumerState<SignInScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController(),
      _password = TextEditingController(),
      _code = TextEditingController();
  bool _busy = false, _obscure = true;
  String? _error;
  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    if (_busy || !_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref
          .read(authStateProvider.notifier)
          .login(_email.text.trim(), _password.text, code: _code.text.trim());
      if (mounted) widget.onAuthSuccess();
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => AuthScaffold(
      child: AutofillGroup(
          child: Form(
              key: _form,
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text('Welcome back.',
                        style: Theme.of(context).textTheme.displaySmall),
                    const SizedBox(height: 8),
                    const Text('Your next ride is waiting.',
                        style: TextStyle(color: AppTheme.muted)),
                    const SizedBox(height: 28),
                    TextFormField(
                        controller: _email,
                        autofillHints: const [AutofillHints.email],
                        keyboardType: TextInputType.emailAddress,
                        textInputAction: TextInputAction.next,
                        decoration: const InputDecoration(
                            labelText: 'Email address',
                            prefixIcon: Icon(Icons.mail_outline)),
                        validator: (s) => s?.contains('@') == true
                            ? null
                            : 'Enter a valid email address'),
                    const SizedBox(height: 16),
                    TextFormField(
                        controller: _password,
                        autofillHints: const [AutofillHints.password],
                        obscureText: _obscure,
                        onFieldSubmitted: (_) => _login(),
                        decoration: InputDecoration(
                            labelText: 'Password',
                            prefixIcon: const Icon(Icons.lock_outline),
                            suffixIcon: IconButton(
                                tooltip: _obscure
                                    ? 'Show password'
                                    : 'Hide password',
                                onPressed: () =>
                                    setState(() => _obscure = !_obscure),
                                icon: Icon(_obscure
                                    ? Icons.visibility_outlined
                                    : Icons.visibility_off_outlined))),
                        validator: (s) => s == null || s.isEmpty
                            ? 'Enter your password'
                            : null),
                    const SizedBox(height: 16),
                    TextFormField(
                        controller: _code,
                        autofillHints: const [AutofillHints.oneTimeCode],
                        maxLength: 32,
                        autocorrect: false,
                        onFieldSubmitted: (_) => _login(),
                        decoration: const InputDecoration(
                            labelText: 'Authenticator or recovery code',
                            helperText:
                                'Only required if two-step verification is enabled',
                            helperMaxLines: 2,
                            prefixIcon: Icon(Icons.security))),
                    Align(
                        alignment: Alignment.centerRight,
                        child: TextButton(
                            onPressed: () => Navigator.push(
                                context,
                                MaterialPageRoute(
                                    builder: (_) =>
                                        const PasswordResetScreen())),
                            child: const Text('Forgot password?'))),
                    if (_error != null)
                      Padding(
                          padding: const EdgeInsets.only(bottom: 16),
                          child: Text(_error!,
                              style: const TextStyle(
                                  color: AppTheme.accentCrimson))),
                    FilledButton(
                        onPressed: _busy ? null : _login,
                        child: Text(_busy ? 'Signing in…' : 'Sign in')),
                    const SizedBox(height: 16),
                    TextButton(
                        onPressed: _busy
                            ? null
                            : () => Navigator.push(
                                context,
                                MaterialPageRoute(
                                    builder: (_) => SignUpScreen(
                                        onAuthSuccess: widget.onAuthSuccess))),
                        child: const Text('New here? Create an account')),
                  ]))));
}
