// Matches auth-service PasswordPolicy: Java UTF-16 length and BCrypt's UTF-8 limit.
export function passwordPolicyError(password) {
  const javaBlank = /^[\u0009-\u000d\u001c-\u0020\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]*$/u;
  if (password.length < 6 || javaBlank.test(password)) return 'Use at least 6 characters, including a non-space character.';
  if (new TextEncoder().encode(password).length > 72) return 'Password must be no more than 72 UTF-8 bytes. Shorten it; emoji and accented characters use more bytes.';
  return '';
}
