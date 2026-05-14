'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Loader2, Trash2, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ConfirmationModalProps {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  title: string;
  description: ReactNode;
  warning?: ReactNode;
  confirmLabel?: string;
  confirmingLabel?: string;
  confirming?: boolean;
  variant?: 'danger' | 'warning';
  icon?: ReactNode;
  confirmIcon?: LucideIcon;
  subtext?: string | null;
  typeToConfirm?: string;
}

export function ConfirmationModal({
  open,
  onConfirm,
  onCancel,
  title,
  description,
  warning,
  confirmLabel = 'Delete',
  confirmingLabel = 'Deleting...',
  confirming = false,
  variant = 'danger',
  icon,
  confirmIcon: ConfirmIcon,
  subtext = "We can't recover this once it's gone.",
  typeToConfirm,
}: ConfirmationModalProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const shouldReduceMotion = useReducedMotion();
  const [confirmInput, setConfirmInput] = useState('');

  useEffect(() => {
    if (!open) {
      setConfirmInput('');
      return;
    }
    if (typeToConfirm && inputRef.current) {
      inputRef.current.focus();
    } else {
      cancelRef.current?.focus();
    }

    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirming) {
        onCancel();
        return;
      }
      if (e.key === 'Tab') {
        const modal = document.querySelector('[role="alertdialog"]');
        const focusable = modal
          ? (Array.from(modal.querySelectorAll('button:not([disabled]), textarea, input:not([disabled]), [tabindex="0"]')) as HTMLElement[])
          : [cancelRef.current, inputRef.current, confirmRef.current].filter(Boolean) as HTMLElement[];
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, confirming, onCancel, typeToConfirm]);

  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  const duration = shouldReduceMotion ? 0 : undefined;
  const confirmDisabled = confirming || (!!typeToConfirm && confirmInput.toLowerCase() !== typeToConfirm.toLowerCase());

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: duration ?? 0.15 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => !confirming && onCancel()}
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            transition={
              shouldReduceMotion
                ? { duration: 0 }
                : { type: 'spring', bounce: 0.15, duration: 0.3 }
            }
            className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-6 mx-4"
            onClick={(e) => e.stopPropagation()}
            role="alertdialog"
            aria-labelledby="confirmation-modal-title"
            aria-describedby="confirmation-modal-desc"
            aria-busy={confirming}
          >
            {icon && (
              <div className={`flex h-10 w-10 items-center justify-center rounded-xl mb-4 ${variant === 'warning' ? 'bg-warning/10' : 'bg-danger/10'}`}>
                {icon}
              </div>
            )}
            <h3
              id="confirmation-modal-title"
              className="text-sm font-semibold text-content-primary mb-2"
            >
              {title}
            </h3>
            <div id="confirmation-modal-desc">
              {warning}
              <div className="text-xs text-content-tertiary mb-1">{description}</div>
            </div>
            {typeToConfirm && (
              <div className="mt-4 space-y-2">
                <p id="type-to-confirm-instruction" className="text-xs text-content-secondary">
                  Type <span className="font-mono font-medium text-content-primary">{typeToConfirm}</span> to confirm
                </p>
                <input
                  ref={inputRef}
                  type="text"
                  value={confirmInput}
                  onChange={(e) => setConfirmInput(e.target.value)}
                  className="w-full rounded-lg border border-edge bg-surface-primary px-3 py-2 text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent"
                  placeholder={typeToConfirm}
                  aria-describedby="type-to-confirm-instruction"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
            )}
            {subtext !== null && (
              <p className={`text-xs font-medium mb-6 ${variant === 'warning' ? 'text-warning/70' : 'text-danger/70'}`}>
                {subtext}
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              <Button
                ref={cancelRef}
                variant="ghost"
                size="sm"
                onClick={onCancel}
                disabled={confirming}
              >
                Cancel
              </Button>
              <Button
                ref={confirmRef}
                variant={variant}
                size="sm"
                onClick={onConfirm}
                disabled={confirmDisabled}
                aria-describedby={typeToConfirm ? 'type-to-confirm-instruction' : undefined}
              >
                {confirming ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {confirmingLabel}
                  </>
                ) : (
                  <>
                    {ConfirmIcon ? <ConfirmIcon className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                    {confirmLabel}
                  </>
                )}
              </Button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
