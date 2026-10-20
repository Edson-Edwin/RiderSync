import { useId, useLayoutEffect, useRef, useState } from 'react';
import { PasswordStrength } from '../arc/password-strength/password-strength';
import { passwordPolicyError } from '../../lib/passwordPolicy';
import '../arc/foundation.css';

const messages = {
  rulesLabel: 'Suggestions for a stronger password',
  summary: ({ label, met, total }) => `Estimated strength: ${label}. ${met} of ${total} suggestions met.`,
};

export default function NewPasswordField({ label = 'New Password', value, onValueChange, ...props }) {
  const input = useRef(null);
  const hintId = useId();
  const [touched, setTouched] = useState(false);
  const validation = passwordPolicyError(value);
  useLayoutEffect(() => { input.current?.setCustomValidity(validation); }, [validation]);
  // Suggestions describe strength; only the server's acceptance policy blocks submission.
  const error = value && (touched || new TextEncoder().encode(value).length > 72) ? validation : '';
  return <div className="arc-date-theme" style={{ minWidth: 0 }}>
    <PasswordStrength {...props} ref={input} label={label} value={value} required minLength={6}
      shortLength={6} countCharacters={password => password.length} error={error} messages={messages} aria-describedby={hintId}
      onValueChange={onValueChange} onBlur={() => setTouched(true)} onInvalid={() => setTouched(true)} />
    <p id={hintId} style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-secondary)', margin: '10px 0 0' }}>
      Required: at least 6 characters, up to 72 UTF-8 bytes. The checklist offers suggestions for a stronger password.
    </p>
  </div>;
}
