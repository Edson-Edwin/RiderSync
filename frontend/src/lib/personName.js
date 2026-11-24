const letter = /\p{L}/u;
const mark = /\p{M}/u;
const letterOrMark = /[\p{L}\p{M}]/u;
const separators = /[. "'\u201c\u201d\u2018\u2019\u2010\u2011-]/u;
const unsupported = /[^\p{L}\p{M}. "'\u201c\u201d\u2018\u2019\u2010\u2011\u200c\u200d-]/u;

export function personName(value) {
  const name = value.replace(/\p{Zs}/gu, ' ').replace(/^ +| +$/g, '');
  if (!name) return { name, error: 'Enter your name.' };
  const characters = Array.from(name);
  if (characters.length > 255) return { name, error: 'Enter a name with 255 characters or fewer.' };
  const invalidJoiner = characters.some((character, index) => {
    if (character !== '\u200c' && character !== '\u200d') return false;
    const previous = characters[index - 1] || '';
    const next = characters[index + 1] || '';
    // Older Malayalam text represents some word-final chillu letters with a virama and joiner.
    return !letterOrMark.test(previous) ||
      (!letterOrMark.test(next) && !(mark.test(previous) && (!next || separators.test(next))));
  });
  if (!letter.test(name) || unsupported.test(name) || invalidJoiner) {
    return { name, error: 'Use letters and marks, spaces, quotes, apostrophes, hyphens or periods in your name.' };
  }
  return { name, error: '' };
}
