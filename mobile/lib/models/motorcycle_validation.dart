int get latestModelYear => DateTime.now().toUtc().year + 1;

String? modelYearError(String? input) =>
    _validateNumber(input, 'Model year', 1885, latestModelYear);

String? engineSizeError(String? input) =>
    _validateNumber(input, 'Engine size (cc)', 1, 10000);

String? _validateNumber(String? input, String label, int min, int max) {
  final text = input?.trim() ?? '';
  if (text.isEmpty) return null;
  final number = int.tryParse(text, radix: 10);
  if (!RegExp(r'^[0-9]+$').hasMatch(text) ||
      number == null ||
      number < min ||
      number > max) {
    return '$label must be a whole number from $min to $max';
  }
  return null;
}
