import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter/foundation.dart';
import '../core/network/api_client.dart';
import '../core/storage/secure_storage.dart';
import '../widgets/app_ui.dart';

class AccountPrivacyScreen extends StatefulWidget {
  const AccountPrivacyScreen({super.key});

  @override
  State<AccountPrivacyScreen> createState() => _AccountPrivacyScreenState();
}

enum _Action { export, delete, status }

class _AccountPrivacyScreenState extends State<AccountPrivacyScreen> {
  final _password = TextEditingController();
  final _code = TextEditingController();
  final _confirmation = TextEditingController();
  final _generation = SecureStorage.sessionGeneration;
  bool _busy = false;
  String _status = '';
  String? _export;

  Future<void> _submit(_Action action) async {
    if (_busy || _generation != SecureStorage.sessionGeneration) return;
    if (action != _Action.status && _password.text.isEmpty) {
      setState(() => _status = 'Enter your current password.');
      return;
    }
    if (action == _Action.delete && _confirmation.text != 'DELETE') {
      setState(() => _status = 'Type DELETE to confirm your request.');
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _export = null;
      _status = 'Contacting RiderSync…';
    });
    String? export;
    late String message;
    try {
      if (action == _Action.status) {
        final cases = await ApiClient.request('GET', '/users/me/support-cases',
            expectedGeneration: _generation) as List;
        final receipts = cases
            .whereType<Map>()
            .where((item) => item['category'] == 'ACCOUNT_DELETION')
            .map(_receipt);
        message = receipts.isEmpty
            ? 'No deletion requests found.'
            : receipts.join('\n');
      } else {
        final deleting = action == _Action.delete;
        final result = await ApiClient.request('POST',
            deleting ? '/users/me/deletion-request' : '/users/me/export',
            expectedGeneration: _generation,
            body: {
              'password': _password.text,
              if (_code.text.trim().isNotEmpty) 'code': _code.text.trim(),
              if (deleting) 'confirmation': _confirmation.text,
            }) as Map;
        if (deleting) {
          message = _receipt(result);
        } else {
          export = const JsonEncoder.withIndent('  ').convert(result);
          message = 'Account export ready. Select the data below to copy it.';
        }
      }
    } catch (error) {
      message = friendlyError(error);
    }
    if (!mounted || _generation != SecureStorage.sessionGeneration) return;
    _password.clear();
    _code.clear();
    _confirmation.clear();
    setState(() {
      _export = export;
      _status = message;
      _busy = false;
    });
  }

  Future<void> _shareExport() async {
    final data = _export;
    if (_busy ||
        data == null ||
        _generation != SecureStorage.sessionGeneration) {
      return;
    }
    setState(() => _busy = true);
    var message = 'Sharing cancelled.';
    try {
      const share = MethodChannel('io.ridersync.mobile/share');
      if (await share.invokeMethod<bool>('shareText', {'text': data}) == true) {
        message = 'Finished sharing the export.';
      }
    } on PlatformException {
      message =
          'The share sheet could not open. You can select the export to copy it.';
    } finally {
      if (mounted && _generation == SecureStorage.sessionGeneration) {
        setState(() {
          _busy = false;
          _status = message;
        });
      }
    }
  }

  String _receipt(Map receipt) =>
      'Deletion request ${receipt['id']} · ${receipt['status']}';

  @override
  void dispose() {
    _password.dispose();
    _code.dispose();
    _confirmation.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Account data and deletion')),
      body: SafeArea(
          child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextField(
              controller: _password,
              obscureText: true,
              enabled: !_busy,
              autofillHints: const [AutofillHints.password],
              decoration: const InputDecoration(labelText: 'Current password')),
          TextField(
              controller: _code,
              enabled: !_busy,
              autocorrect: false,
              enableSuggestions: false,
              autofillHints: const [AutofillHints.oneTimeCode],
              decoration: const InputDecoration(
                  labelText: 'Authenticator or recovery code',
                  helperText: 'For accounts with two-step verification.')),
          OutlinedButton(
              onPressed: _busy ? null : () => _submit(_Action.export),
              child: const Text('View account export')),
          const Divider(),
          const Text(
              'Request account deletion. The support team reviews active bookings and records that require retention before removing your account.'),
          TextField(
              controller: _confirmation,
              enabled: !_busy,
              autocorrect: false,
              decoration:
                  const InputDecoration(labelText: 'Type DELETE to confirm')),
          OutlinedButton(
              onPressed: _busy ? null : () => _submit(_Action.delete),
              child: const Text('Request account deletion')),
          TextButton(
              onPressed: _busy ? null : () => _submit(_Action.status),
              child: const Text('Check deletion request status')),
          Semantics(liveRegion: true, child: Text(_status)),
          if (_export != null) ...[
            if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS)
              OutlinedButton(
                  onPressed: _busy ? null : _shareExport,
                  child: const Text('Share private export…')),
            TextButton(
                onPressed: _busy
                    ? null
                    : () => setState(() {
                          _export = null;
                          _status = '';
                        }),
                child: const Text('Hide exported data')),
            SelectableText(_export!),
          ],
        ],
      )));
}
