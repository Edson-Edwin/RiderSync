import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../domain/auth_provider.dart';
import '../../../widgets/app_ui.dart';
import '../../../theme/app_theme.dart';
import 'widgets/auth_scaffold.dart';

class OtpVerificationScreen extends ConsumerStatefulWidget {
  final String email;
  final VoidCallback onAuthSuccess;
  const OtpVerificationScreen(
      {super.key, required this.email, required this.onAuthSuccess});
  @override
  ConsumerState<OtpVerificationScreen> createState() =>
      _OtpVerificationScreenState();
}

class _OtpVerificationScreenState extends ConsumerState<OtpVerificationScreen> {
  final _code = TextEditingController();
  Timer? _timer;
  int _remaining = 60;
  bool _busy = false;
  String? _error;
  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && _remaining > 0) setState(() => _remaining--);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _code.dispose();
    super.dispose();
  }

  Future<void> _verify() async {
    if (_busy) return;
    if (_code.text.length != 6) {
      setState(() => _error = 'Enter the 6-digit code from your email.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref
          .read(authStateProvider.notifier)
          .verifyOtp(widget.email, _code.text);
      if (mounted) widget.onAuthSuccess();
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _resend() async {
    if (_busy || _remaining > 0) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(authStateProvider.notifier).resendOtp(widget.email);
      if (mounted) {
        setState(() => _remaining = 60);
        showMessage(context, 'A new code is on its way.');
      }
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => AuthScaffold(
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Check your inbox.',
            style: Theme.of(context).textTheme.displaySmall),
        const SizedBox(height: 12),
        Text('Enter the 6-digit code sent to ${widget.email}.',
            style: const TextStyle(color: AppTheme.muted)),
        const SizedBox(height: 28),
        TextField(
            controller: _code,
            autofocus: true,
            keyboardType: TextInputType.number,
            autofillHints: const [AutofillHints.oneTimeCode],
            inputFormatters: [
              FilteringTextInputFormatter.digitsOnly,
              LengthLimitingTextInputFormatter(6)
            ],
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 26, letterSpacing: 10),
            decoration: const InputDecoration(labelText: 'Verification code'),
            onSubmitted: (_) => _verify()),
        const SizedBox(height: 16),
        if (_error != null)
          Text(_error!, style: const TextStyle(color: AppTheme.accentCrimson)),
        const SizedBox(height: 16),
        FilledButton(
            onPressed: _busy ? null : _verify,
            child: Text(_busy ? 'Please wait…' : 'Verify email')),
        const SizedBox(height: 12),
        TextButton(
            onPressed: _busy || _remaining > 0 ? null : _resend,
            child: Text(_remaining > 0
                ? 'Resend code in ${_remaining}s'
                : 'Resend code')),
        TextButton(
            onPressed: _busy ? null : () => Navigator.pop(context),
            child: const Text('Use another email'))
      ]));
}
