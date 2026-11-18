import 'package:phone_numbers_parser/phone_numbers_parser.dart';

const phoneHint = 'Indian number, or +country code for another country';
const invalidPhone = 'Enter a complete Indian number or use +country code.';
const duplicatePhone = 'This phone number is already in your safety contacts.';

String? normalizedPhone(String? input) {
  if (input == null || input.length > 64) return null;
  final text = input.trim();
  if (!RegExp(r'^\+?[0-9 ()\-]+$').hasMatch(text)) return null;
  final digits = text.replaceAll(RegExp(r'[ ()\-]'), '');
  if (digits.isEmpty || digits.startsWith('00')) return null;
  try {
    final phone = digits.startsWith('+')
        ? PhoneNumber.parse(digits)
        : PhoneNumber.parse(digits, destinationCountry: IsoCode.IN);
    return phone.isValid() ? phone.international : null;
  } on PhoneNumberException {
    return null;
  }
}

String? phoneError(String? input) =>
    normalizedPhone(input) == null ? invalidPhone : null;
