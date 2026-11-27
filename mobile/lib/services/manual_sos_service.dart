import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../core/network/api_client.dart';
import '../core/network/request_id.dart';
import '../core/storage/secure_storage.dart';
import '../models/contact_phone.dart';

class SosReceipt {
  final String id, name, phone, status;
  final String? ackPath, composerOutcome;
  String get statusLabel =>
      (status == 'COMPOSER_OPENED'
          ? sosOutcomeLabels[composerOutcome]
          : null) ??
      sosStatusLabels[status] ??
      'Delivery unconfirmed';
  SosReceipt.fromJson(Map<String, dynamic> raw)
      : id = raw['id'] as String,
        name = raw['name'] as String,
        phone = raw['phone_number'] as String,
        status = raw['status'] as String,
        ackPath = raw['ack_path'] as String?,
        composerOutcome = raw['composer_outcome'] as String?;
}

class SosIncident {
  final String id, status;
  final DateTime expires;
  final List<SosReceipt> recipients;
  SosIncident.fromJson(Map<String, dynamic> raw)
      : id = raw['id'] as String,
        status = raw['status'] as String,
        expires = DateTime.parse(raw['expires_at']).toUtc(),
        recipients = (raw['recipients'] as List)
            .map((r) => SosReceipt.fromJson(Map<String, dynamic>.from(r)))
            .toList();
  bool active(DateTime now) => status == 'OPEN' && expires.isAfter(now);
}

class SosFix {
  final double latitude, longitude, accuracy;
  final DateTime measured;
  SosFix(this.latitude, this.longitude, this.accuracy, this.measured);
  bool usable(DateTime now) {
    final age = now.difference(measured);
    return latitude.isFinite &&
        latitude.abs() <= 90 &&
        longitude.isFinite &&
        longitude.abs() <= 180 &&
        accuracy.isFinite &&
        accuracy > 0 &&
        !age.isNegative &&
        age < const Duration(minutes: 1);
  }
}

Uri? sosPublicOrigin(String value) {
  final uri = Uri.tryParse(value);
  if (uri == null ||
      uri.scheme != 'https' ||
      uri.host.isEmpty ||
      uri.userInfo.isNotEmpty ||
      uri.hasQuery ||
      uri.hasFragment ||
      (uri.path.isNotEmpty && uri.path != '/')) return null;
  return uri;
}

Uri? sosAckLink(Uri? origin, String? path) {
  if (origin == null ||
      sosPublicOrigin(origin.toString()) == null ||
      path == null ||
      !RegExp(r'^/sos/respond#[a-zA-Z0-9._~-]{16,512}$').hasMatch(path))
    return null;
  return origin.resolve(path);
}

String sosMessage({SosFix? fix, Uri? acknowledgment, required DateTime now}) {
  final lines = ['I need help. Please call me as soon as you can.'];
  if (fix != null && fix.usable(now)) {
    lines.add(
        'My GPS fix: ${fix.latitude.toStringAsFixed(5)}, ${fix.longitude.toStringAsFixed(5)} '
        '(±${fix.accuracy.ceil()} m, measured ${fix.measured.toUtc().toIso8601String()}, '
        '${now.difference(fix.measured).inSeconds}s before review).');
  }
  if (acknowledgment != null)
    lines.add('Confirm you saw my request: $acknowledgment');
  return lines.join('\n');
}

Uri sosComposer(String number, String body) {
  final phone = normalizedPhone(number);
  if (phone == null) {
    throw const FormatException('Choose a valid phone number.');
  }
  return Uri(
      scheme: 'sms', path: phone, query: 'body=${Uri.encodeComponent(body)}');
}

enum SosComposeResult {
  opened(
      'SMS composer opened. Check the message and send it there. Delivery is unconfirmed.'),
  sent('Messages accepted the SMS for sending. Delivery is unconfirmed.'),
  cancelled('SMS cancelled. No message was sent.'),
  failed(
      'Messages could not send the SMS. Copy the message or call this person.'),
  unavailable(
      'SMS composer unavailable. Copy the message or call this person.');

  const SosComposeResult(this.message);
  final String message;

  String get attemptStatus =>
      this == unavailable ? 'COMPOSER_FAILED' : 'COMPOSER_OPENED';
  String? get nativeOutcome => switch (this) {
        sent => 'SUBMITTED',
        cancelled => 'CANCELLED',
        failed => 'FAILED',
        _ => null,
      };
  bool get offerCopy => this == unavailable || this == failed;
}

Future<SosComposeResult> composeSos(String number, String body) async {
  final phone = normalizedPhone(number);
  if (phone == null) {
    throw const FormatException('Choose a valid phone number.');
  }
  try {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS) {
      final result = await const MethodChannel('ridersync/sms')
          .invokeMethod<String>('compose', {'recipient': phone, 'body': body});
      return switch (result) {
        'sent' => SosComposeResult.sent,
        'cancelled' => SosComposeResult.cancelled,
        'failed' => SosComposeResult.failed,
        _ => SosComposeResult.unavailable,
      };
    }
    return await launchUrl(sosComposer(phone, body),
            mode: LaunchMode.externalApplication)
        ? SosComposeResult.opened
        : SosComposeResult.unavailable;
  } on PlatformException {
    return SosComposeResult.unavailable;
  } on MissingPluginException {
    return SosComposeResult.unavailable;
  }
}

const sosOutcomeLabels = {
  'SUBMITTED': 'Messages accepted the SMS for sending · delivery unconfirmed',
  'CANCELLED': 'SMS cancelled in Messages · no message sent',
  'FAILED': 'Messages reported that sending failed',
};

const sosStatusLabels = {
  'REQUESTED': 'Request prepared · sending and delivery unconfirmed',
  'COMPOSER_OPENED': 'SMS composer opened · delivery unconfirmed',
  'COMPOSER_FAILED': 'SMS composer failed to open · delivery unconfirmed',
  'ACKNOWLEDGED': 'Acknowledged via contact link',
  'OPEN': 'Open',
  'CANCELLED': 'Cancelled',
  'RESOLVED': 'Resolved',
  'EXPIRED': 'Expired',
};

bool recentSosDraft(Map<String, dynamic> draft, DateTime now) {
  final created = DateTime.tryParse(draft['created_at']?.toString() ?? '');
  if (created == null) return false;
  final age = now.difference(created);
  return !age.isNegative && age < const Duration(hours: 24);
}

class ManualSosService {
  static const _path = '/users/me/sos';
  static const _storage = FlutterSecureStorage();
  static Uri? get origin {
    const configured = String.fromEnvironment('PUBLIC_WEB_ORIGIN');
    return sosPublicOrigin(configured.isNotEmpty
        ? configured
        : kIsWeb
            ? Uri.base.origin
            : '');
  }

  // Persist only the idempotency key and selected contact IDs for an uncertain
  // submission. GPS, phone numbers and acknowledgment links stay out of this record.
  static Future<String> _draftKey() async {
    final parts = (await SecureStorage.getAccessToken())?.split('.');
    if (parts == null || parts.length != 3)
      throw const FormatException('Please sign in again.');
    final claims = jsonDecode(
        utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))));
    final subject = claims is Map ? claims['sub'] : null;
    if (subject is! String || subject.isEmpty)
      throw const FormatException('Please sign in again.');
    return 'sos_request_${base64UrlEncode(utf8.encode(jsonEncode([
          ApiClient.baseUrl,
          subject
        ])))}';
  }

  static Future<Map<String, dynamic>?> pending() async {
    final raw = await _storage.read(key: await _draftKey());
    if (raw == null) return null;
    final draft = Map<String, dynamic>.from(jsonDecode(raw));
    return {...draft, 'expired': !recentSosDraft(draft, DateTime.now())};
  }

  static Future<void> forgetDraft() async =>
      _storage.delete(key: await _draftKey());

  static Future<SosIncident?> latest() async {
    final raw = await ApiClient.get(_path);
    return raw == null
        ? null
        : SosIncident.fromJson(Map<String, dynamic>.from(raw));
  }

  static Future<SosIncident> create(Set<String> ids) async {
    if (ids.isEmpty || ids.length > 50) {
      throw const FormatException('Choose between one and 50 saved contacts.');
    }
    final generation = SecureStorage.sessionGeneration;
    final key = await _draftKey();
    final selected = ids.toList()..sort();
    final previous = await _storage.read(key: key);
    final now = DateTime.now().toUtc();
    final draft = previous == null
        ? {
            'request_id': newRequestId(),
            'contact_ids': selected,
            'created_at': now.toIso8601String()
          }
        : Map<String, dynamic>.from(jsonDecode(previous));
    if (!recentSosDraft(draft, now)) {
      throw const FormatException(
          'The unfinished request is too old to retry. Check the latest status, discard the draft and review a new request.');
    }
    final body = {
      'request_id': draft['request_id'],
      'contact_ids': draft['contact_ids']
    };
    if (jsonEncode(body['contact_ids']) != jsonEncode(selected)) {
      throw const FormatException(
          'Retry your original contacts or refresh and discard the unfinished draft.');
    }
    if (generation != SecureStorage.sessionGeneration)
      throw const FormatException('Reopen SOS for this account.');
    await SecureStorage.writePrivateDraft(key, jsonEncode(draft), generation);
    if (generation != SecureStorage.sessionGeneration)
      throw const FormatException('Reopen SOS for this account.');
    final result =
        SosIncident.fromJson(await ApiClient.post(_path, body: body));
    await _storage.delete(key: key);
    return result;
  }

  static Future<SosIncident> attempt(
          String id, String receipt, SosComposeResult result) async =>
      SosIncident.fromJson(await ApiClient.post(
          '$_path/${Uri.encodeComponent(id)}/recipients/${Uri.encodeComponent(receipt)}/attempt',
          body: {
            'status': result.attemptStatus,
            if (result.nativeOutcome != null)
              'composer_outcome': result.nativeOutcome
          }));
  static Future<SosIncident> close(String id, String status) async =>
      SosIncident.fromJson(await ApiClient.post(
          '$_path/${Uri.encodeComponent(id)}/close',
          body: {'status': status}));
}
