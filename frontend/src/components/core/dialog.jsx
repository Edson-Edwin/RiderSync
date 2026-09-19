import React, { createContext, useContext, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

const DialogContext = createContext({
  open: false,
  setOpen: () => {},
});

export function Dialog({ children, open: controlledOpen, onOpenChange }) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const setOpen = (val) => {
    if (!isControlled) {
      setUncontrolledOpen(val);
    }
    if (onOpenChange) {
      onOpenChange(val);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  return (
    <DialogContext.Provider value={{ open, setOpen }}>
      {children}
    </DialogContext.Provider>
  );
}

export function DialogTrigger({ className, children, onClick, ...props }) {
  const { setOpen } = useContext(DialogContext);

  const handleClick = (e) => {
    if (onClick) onClick(e);
    setOpen(true);
  };

  return (
    <button
      type="button"
      className={cn(
        'inline-flex items-center justify-center rounded-xl font-medium transition-all duration-200 cursor-pointer',
        className
      )}
      onClick={handleClick}
      {...props}
    >
      {children}
    </button>
  );
}

export function DialogContent({ className, children, ...props }) {
  const { open, setOpen } = useContext(DialogContext);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4">
          {/* Dark Backdrop overlay with blur */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/40 backdrop-blur-sm"
            onClick={() => setOpen(false)}
          />

          {/* Modal Content */}
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className={cn(
              'relative z-10 w-full max-w-md bg-white p-6 border border-zinc-200 rounded-2xl shadow-2xl text-zinc-900',
              className
            )}
            {...props}
          >
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function DialogHeader({ className, children, ...props }) {
  return (
    <div className={cn('flex flex-col space-y-1.5 text-left', className)} {...props}>
      {children}
    </div>
  );
}

export function DialogTitle({ className, children, ...props }) {
  return (
    <h3
      className={cn('text-xl font-bold tracking-tight text-zinc-900', className)}
      {...props}
    >
      {children}
    </h3>
  );
}

export function DialogDescription({ className, children, ...props }) {
  return (
    <p
      className={cn('text-sm text-zinc-600', className)}
      {...props}
    >
      {children}
    </p>
  );
}

export function DialogClose({ className, children, onClick, ...props }) {
  const { setOpen } = useContext(DialogContext);

  const handleClick = (e) => {
    if (onClick) onClick(e);
    setOpen(false);
  };

  return (
    <button
      type="button"
      className={cn(
        'absolute right-4 top-4 rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 transition-colors cursor-pointer',
        className
      )}
      onClick={handleClick}
      aria-label="Close dialog"
      {...props}
    >
      {children || <X size={18} />}
    </button>
  );
}

/**
 * DialogBasic Component - Matches user exact code with light mode white background & black text.
 */
export function DialogBasic({ triggerText = "Download for Linux" }) {
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!email) return;
    setSubmitted(true);
  };

  return (
    <Dialog>
      <DialogTrigger className="inline-flex items-center gap-2 bg-zinc-950 px-6 py-3 text-sm font-medium text-white hover:bg-zinc-800 transition-all rounded-full border border-zinc-950 shadow-sm cursor-pointer">
        <span className="font-mono text-xs text-zinc-400">&gt;_</span>
        <span>{triggerText}</span>
      </DialogTrigger>
      <DialogContent className="w-full max-w-md bg-white p-8 rounded-3xl shadow-2xl border border-zinc-200/80">
        <DialogHeader>
          <DialogTitle className="text-zinc-950 font-bold text-2xl tracking-tight">
            Join the waitlist
          </DialogTitle>
          <DialogDescription className="text-zinc-500 text-sm mt-1">
            Enter your email address to receive updates when we launch.
          </DialogDescription>
        </DialogHeader>

        {submitted ? (
          <div className="mt-6 p-4 rounded-xl bg-zinc-50 border border-zinc-200 text-center">
            <div className="text-2xl mb-2">⚡</div>
            <h4 className="text-zinc-900 font-bold text-base">You're on the list!</h4>
            <p className="text-zinc-600 text-xs mt-1">
              We've saved <span className="text-zinc-900 font-semibold">{email}</span>. We'll reach out as soon as RiderSync access expands.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 flex flex-col space-y-4">
            <label htmlFor="waitlist-email" className="sr-only">
              Email
            </label>
            <input
              id="waitlist-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-10 w-full rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-900 outline-none focus:ring-2 focus:ring-black/10 sm:text-sm placeholder:text-zinc-400"
              placeholder="Enter your email"
            />
            <button
              className="inline-flex items-center justify-center self-end rounded-lg bg-black px-4 py-2 text-sm font-medium text-zinc-50 hover:bg-zinc-800 transition-all cursor-pointer"
              type="submit"
            >
              Join now
            </button>
          </form>
        )}
        <DialogClose />
      </DialogContent>
    </Dialog>
  );
}

export default DialogBasic;
