import { Dialog, DialogClose, DialogContent } from '../arc/dialog/dialog';
import './DecisionDialog.css';

// For decisions opened by a row action, restore focus to the actual launching button.
export default function DecisionDialog({ open, onOpenChange, title, description, children, confirmLabel, onConfirm, confirmDisabled = false, busy = false, error, returnFocusRef, cancelLabel = 'Cancel', destructive = false, className }) {
  return <Dialog open={open} onOpenChange={next => { if (!busy) onOpenChange(next); }}>
    <DialogContent className={className} title={title} description={description} busy={busy} aria-busy={busy}
      onOpenAutoFocus={event => { event.preventDefault(); event.currentTarget?.focus?.(); }}
      onCloseAutoFocus={event => { if (returnFocusRef?.current?.isConnected) { event.preventDefault(); returnFocusRef.current.focus({ preventScroll: true }); } }}>
      {children}
      {error && <p className="decision-error" role="alert">{error}</p>}
      <div className="decision-actions">
        <DialogClose asChild><button type="button" className="decision-secondary" disabled={busy}>{cancelLabel}</button></DialogClose>
        <button type="button" className={`decision-primary${destructive ? ' decision-danger' : ''}`} disabled={busy || confirmDisabled} onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </DialogContent>
  </Dialog>;
}
