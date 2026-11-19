import 'package:flutter_test/flutter_test.dart';
import 'package:roadsync_mobile/models/contact_phone.dart';

void main() {
  test('normalizes Indian local, trunk, and explicit international numbers',
      () {
    for (final input in [
      ' 98765 43210 ',
      '09876543210',
      '919876543210',
      '+91 (98765) 43210'
    ]) {
      expect(normalizedPhone(input), '+919876543210', reason: input);
    }
    expect(normalizedPhone('+44 20 7946 0958'), '+442079460958');
    expect(normalizedPhone('+1 (415) 555-2671'), '+14155552671');
  });

  test('rejects incomplete and uncallable numbers without stripping junk', () {
    for (final input in [
      '',
      ' ',
      '12345',
      'not-a-phone',
      'abc9876543210',
      '+1 4155552671 ext 2',
      '++919876543210',
      '98765+43210',
      '+999123456789',
      '00442079460958',
      '+91 00000 00000'
    ]) {
      expect(normalizedPhone(input), isNull, reason: input);
    }
  });
}
