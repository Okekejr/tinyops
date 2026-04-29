'use client';

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { Kbd } from '@/components/ui/kbd';
import { motion, AnimatePresence } from 'framer-motion';

interface ShortcutHelpProps {
  open: boolean;
  onClose: () => void;
}

const shortcuts = [
  { key: 'A', description: 'Approve current request' },
  { key: 'D', description: 'Deny (press twice to confirm)' },
  { key: 'N', description: 'Next pending approval' },
  { key: 'P', description: 'Previous approval' },
  { key: '?', description: 'Toggle this help' },
  { key: 'Esc', description: 'Cancel / close' },
];

export function ShortcutHelp({ open, onClose }: ShortcutHelpProps) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    dialogRef.current?.focus();
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"
            onClick={onClose}
          />
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-label="Keyboard shortcuts"
            tabIndex={-1}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
            className="fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[340px] rounded-xl border border-edge bg-surface-primary shadow-xl outline-none"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-edge">
              <h2 className="text-sm font-semibold text-content-primary">Keyboard Shortcuts</h2>
              <button
                onClick={onClose}
                className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-surface-tertiary transition-colors"
              >
                <X className="h-3.5 w-3.5 text-content-tertiary" />
              </button>
            </div>
            <div className="px-5 py-4">
              <p className="text-2xs font-medium text-content-tertiary uppercase tracking-wider mb-3">
                Approvals
              </p>
              <div className="space-y-2.5">
                {shortcuts.map((s) => (
                  <div key={s.key} className="flex items-center gap-3">
                    <Kbd className="w-8 justify-center">{s.key}</Kbd>
                    <span className="text-xs text-content-secondary">{s.description}</span>
                  </div>
                ))}
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
