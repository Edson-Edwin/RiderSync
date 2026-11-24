import { expect, it } from 'vitest';
import { personName } from './personName';

it.each([
  "José D'Souza", 'Rider "Test"', 'Jose\u0301 D’Souza', 'Anu-Mary', 'അനു', 'மீனா', 'आरव', 'ಅನು',
  'അന്\u200d', 'അന്\u200d കുമാർ', 'A. R. Rahman', '𑄃', '李',
])('preserves the rider’s name %s', name => {
  expect(personName(' \u00a0' + name + ' ')).toEqual({ name, error: '' });
});
it.each([' ', '123', 'A\nB', 'A\n', "A\tB", 'A<>B', 'A\u202eB', 'A\u200d', 'A\u200d\u200dB', 'A'.repeat(256)])(
  'rejects invalid name %j', invalid => expect(personName(invalid).error).toBeTruthy(),
);
it('maps ordinary Unicode space separators without changing letter or mark sequences', () => {
  expect(personName('   José\u00a0 D’Souza  ').name).toBe('José  D’Souza');
  expect(personName('𑄃'.repeat(255)).error).toBe('');
});
