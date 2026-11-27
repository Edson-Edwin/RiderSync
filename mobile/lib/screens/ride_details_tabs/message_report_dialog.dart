import 'package:flutter/material.dart';
import '../../core/network/api_client.dart';
import '../../core/storage/secure_storage.dart';
import '../../widgets/app_ui.dart';

class MessageReportDialog extends StatefulWidget {
  final String messageId;
  const MessageReportDialog({super.key, required this.messageId});

  @override
  State<MessageReportDialog> createState() => _MessageReportDialogState();
}

class _MessageReportDialogState extends State<MessageReportDialog> {
  final _generation = SecureStorage.sessionGeneration;
  final _details = TextEditingController();
  bool _sending = false;
  String? _error, _receipt;

  @override
  void dispose() {
    _details.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_sending ||
        _receipt != null ||
        _generation != SecureStorage.sessionGeneration) {
      return;
    }
    final description = _details.text.trim();
    if (description.isEmpty ||
        description.length > 4000 ||
        description.contains('\u0000')) {
      setState(
          () => _error = 'Describe what happened in 1 to 4000 characters.');
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final result = await ApiClient.request('POST', '/users/me/support-cases',
          expectedGeneration: _generation,
          body: {
            'category': 'MODERATION',
            'subject': 'Ride chat message',
            'reference_type': 'MESSAGE',
            'reference_id': widget.messageId,
            'description': description
          });
      if (result is! Map ||
          result['id'] is! String ||
          (result['id'] as String).isEmpty ||
          result['status'] != 'OPEN') {
        throw const FormatException(
            'RiderSync could not confirm your report. Check your support requests before sending again.');
      }
      if (mounted && _generation == SecureStorage.sessionGeneration) {
        _details.clear();
        setState(() => _receipt = result['id'] as String);
      }
    } catch (error) {
      if (mounted && _generation == SecureStorage.sessionGeneration) {
        setState(() => _error = friendlyError(error));
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
      canPop: !_sending,
      child: AlertDialog(
        scrollable: true,
        title: Text(_receipt == null ? 'Report message' : 'Report received'),
        content: _receipt == null
            ? Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                    const Text(
                        'Your explanation and a reference to this message go to RiderSync support privately.'),
                    TextField(
                        controller: _details,
                        enabled: !_sending,
                        minLines: 2,
                        maxLines: 4,
                        maxLength: 4000,
                        decoration:
                            const InputDecoration(labelText: 'What happened?')),
                    if (_error != null)
                      Semantics(liveRegion: true, child: Text(_error!)),
                  ])
            : SelectableText('Open support case $_receipt'),
        actions: [
          TextButton(
              onPressed: _sending ? null : () => Navigator.pop(context),
              child: Text(_receipt == null ? 'Cancel' : 'Done')),
          if (_receipt == null)
            FilledButton(
                onPressed: _sending ? null : _submit,
                child: Text(_sending ? 'Submitting…' : 'Submit report')),
        ],
      ));
}
