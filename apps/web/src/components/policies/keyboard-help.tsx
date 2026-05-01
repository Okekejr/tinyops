'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';

interface ShortcutGroup {
  title: string;
  shortcuts: Array<{ keys: string; label: string }>;
}

interface KeyboardHelpProps {
  open: boolean;
  onClose: () => void;
  groups: ShortcutGroup[];
}

export function KeyboardHelp({ open, onClose, groups }: KeyboardHelpProps) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="button"
            aria-label="Close keyboard shortcuts"
            className="fixed inset-0 z-[var(--z-dialog-backdrop)] bg-black/50"
            onClick={onClose}
          />
          <div className="fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 400, damping: 30 }}
              className="w-full max-w-md rounded-2xl border border-edge/40 bg-surface-elevated shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between px-5 py-3 border-b border-edge/30">
                <h3 className="text-sm font-semibold text-content-primary">Keyboard shortcuts</h3>
                <button
                  onClick={onClose}
                  className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-surface-secondary transition-colors"
                >
                  <X className="h-4 w-4 text-content-tertiary" />
                </button>
              </div>
              <div className="px-5 py-4 max-h-[60vh] overflow-y-auto space-y-5">
                {groups.map((group) => (
                  <div key={group.title}>
                    <p className="text-2xs font-medium text-content-tertiary uppercase tracking-wider mb-2">
                      {group.title}
                    </p>
                    <div className="space-y-1.5">
                      {group.shortcuts.map((s) => (
                        <div key={s.keys} className="flex items-center justify-between">
                          <span className="text-xs text-content-secondary">{s.label}</span>
                          <div className="flex items-center gap-1">
                            {s.keys.split('+').map((key) => (
                              <kbd
                                key={key}
                                className="px-1.5 py-0.5 rounded bg-surface-tertiary text-2xs font-mono text-content-tertiary min-w-[20px] text-center"
                              >
                                {key.trim()}
                              </kbd>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <div className="px-5 py-2.5 border-t border-edge/30 text-2xs text-content-tertiary text-center">
                Press <kbd className="px-1 py-0.5 rounded bg-surface-tertiary font-mono">?</kbd> to toggle this panel
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
