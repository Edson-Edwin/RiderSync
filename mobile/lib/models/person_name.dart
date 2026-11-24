final _space = RegExp(r'\p{Zs}', unicode: true);
final _edgeSpaces = RegExp(r'^ +| +$');
final _letter = RegExp(r'\p{L}', unicode: true);
final _letterOrMark = RegExp(r'^[\p{L}\p{M}]$', unicode: true);
final _mark = RegExp(r'^\p{M}$', unicode: true);
final _separator = RegExp(r"""^[ .'"‘’“”‐‑-]$""");
final _unsupported =
    RegExp(r"""[^\p{L}\p{M} .'"‘’“”‐‑\u200C\u200D-]""", unicode: true);

const _nameCharacters =
    'Enter a name using letters, spaces, apostrophes, hyphens, periods or quotes.';

String normalizePersonName(String name) =>
    name.replaceAll(_space, ' ').replaceAll(_edgeSpaces, '');

String? personNameError(String? input) {
  final name = normalizePersonName(input ?? '');
  if (name.isEmpty) return 'Enter your name.';
  final letters = name.runes.toList();
  if (letters.length > 255) return 'Enter a name of up to 255 characters.';
  if (!_letter.hasMatch(name) || _unsupported.hasMatch(name)) {
    return _nameCharacters;
  }

  for (var i = 0; i < letters.length; i++) {
    if (letters[i] != 0x200C && letters[i] != 0x200D) continue;
    final before = i == 0 ? '' : String.fromCharCode(letters[i - 1]);
    final after =
        i == letters.length - 1 ? '' : String.fromCharCode(letters[i + 1]);
    final joinsLetters =
        _letterOrMark.hasMatch(before) && _letterOrMark.hasMatch(after);
    // Older Malayalam chillu spellings can end a word with a joiner.
    final endsAfterMark =
        _mark.hasMatch(before) && (after.isEmpty || _separator.hasMatch(after));
    if (!joinsLetters && !endsAfterMark) return _nameCharacters;
  }
  return null;
}
