import 'dart:convert';

/// Matches the web client and the auth service's Java/BCrypt limits.
String? passwordPolicyError(String? value) {
  final password = value ?? '';
  final javaBlank = RegExp(
      r'^[\u0009-\u000d\u001c-\u0020\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]*$');
  if (password.length < 6 || javaBlank.hasMatch(password)) {
    return 'Use at least 6 characters, including a non-space character.';
  }
  if (utf8.encode(password).length > 72) {
    return 'Use no more than 72 UTF-8 bytes; emoji use more bytes.';
  }
  return null;
}
