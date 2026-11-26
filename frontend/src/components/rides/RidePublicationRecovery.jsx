import React, { useState } from 'react';
import { RidesAPI } from '../../api';

/**
 * @param {{ onPublished?: (ride: {id: string}) => void, disabled?: boolean, overlay?: boolean }} props
 */
export default function RidePublicationRecovery({
  onPublished,
  disabled,
  overlay = false,
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dismissed, setDismissed] = useState(
    /** @type {string | null} */ (null),
  );
  let pending;
  try {
    pending = RidesAPI.pendingPublication?.();
  } catch {
    return null;
  }
  if (!pending || pending.key === dismissed || disabled) return null;

  async function retry() {
    setBusy(true);
    setError('');
    try {
      const ride = await RidesAPI.retryPublication(pending.key);
      onPublished?.(ride);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Could not recover the previous publication.',
      );
    } finally {
      setBusy(false);
    }
  }
  function dismiss() {
    try {
      RidesAPI.dismissPublication(pending.key);
      setDismissed(pending.key);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Could not recover the previous publication.',
      );
    }
  }
  return (
    <section
      aria-label="Previous ride publication"
      style={
        overlay
          ? {
              position: 'absolute',
              top: 12,
              left: 12,
              zIndex: 10,
              background: 'white',
              padding: 12,
            }
          : undefined
      }
    >
      <p>
        The previous ride may already be published. Retry to open it, or check
        your rides before starting another.
      </p>
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={busy} onClick={retry}>
        Retry previous publication
      </button>
      <button type="button" disabled={busy} onClick={dismiss}>
        Dismiss previous publication
      </button>
    </section>
  );
}
