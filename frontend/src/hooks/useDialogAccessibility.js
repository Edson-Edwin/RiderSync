import { useEffect, useRef } from 'react';

let scrollLocks = 0;
let previousOverflow = '';
const focusable = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export default function useDialogAccessibility(open, onClose, contentRef, returnFocusRef) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open || !contentRef.current) return;
    const content = contentRef.current;
    const previousFocus = returnFocusRef?.current || document.activeElement;
    if (scrollLocks++ === 0) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    const controls = () => [...content.querySelectorAll(focusable)].filter(node => node.getClientRects().length && !node.closest('[inert]'));
    // Focus the dialog itself so opening a form does not immediately raise a phone keyboard.
    content.focus({ preventScroll: true });
    const keydown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current?.();
      }
      if (event.key !== 'Tab') return;
      const items = controls();
      const first = items[0];
      const last = items.at(-1);
      if (!first) { event.preventDefault(); content.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === content)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !content.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    };
    content.addEventListener('keydown', keydown);
    return () => {
      content.removeEventListener('keydown', keydown);
      if (--scrollLocks === 0) document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [open, contentRef, returnFocusRef]);
}
