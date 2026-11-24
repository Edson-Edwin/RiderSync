import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/models/person_name.dart';

void main() {
  test('names accept letters, combining marks, initials and mononyms', () {
    for (final name in [
      "José D'Souza",
      'Jose\u0301 D’Souza',
      'A. Lakshmi‑Devi',
      'Kiran “K”',
      'അഞ്ജലി',
      'അനില്\u200D',
      'தமிழரசி',
      'क्\u200Dषण',
      'ईशा',
      'ಕಾವ್ಯ',
      '李',
      '\u{10400}',
    ]) {
      expect(personNameError(name), isNull, reason: name);
    }
    expect(normalizePersonName('\u00A0José\u202F  D’Souza\u2009'),
        'José   D’Souza');
    expect(personNameError(List.filled(255, '\u{10400}').join()), isNull);
  });

  test('names reject controls, digits, markup and misplaced joiners', () {
    for (final name in [
      '',
      '  ',
      'A1',
      '<A>',
      '\tA',
      'A\n',
      'A\u0000',
      'A\u001f',
      'A\u202E',
      'A\u200B',
      '\u200cA',
      'A\u200d',
      'A\u200D B',
      'A💛',
      '’\u0301',
      List.filled(256, 'A').join(),
    ]) {
      expect(personNameError(name), isNotNull, reason: name);
    }
  });
}
