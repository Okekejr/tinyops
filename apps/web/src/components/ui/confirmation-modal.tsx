'use client';

import { useEffect, useRef, type ReactNode } from 'react';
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
  subtext = "We can’t recover this once it’s gone.",
}: ConfirmationModalProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();

    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirming) {
        onCancel();
        return;
      }
      if (e.key === 'Tab') {
        const focusable = [cancelRef.current, confirmRef.current].filter(
          Boolean,
        ) as HTMLElement[];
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
  }, [open, confirming, onCancel]);

  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  const duration = shouldReduceMotion ? 0 : undefined;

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
              <p className="text-xs text-content-tertiary mb-1">{description}</p>
            </div>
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
                disabled={confirming}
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
