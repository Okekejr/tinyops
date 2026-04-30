'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';

interface ShortcutHelpProps {
  open: boolean;
  onClose: () => void;
}

const shortcutGroups = [
  {
    title: 'Navigation',
    shortcuts: [
      { keys: ['G', 'H'], label: 'Go to Dashboard' },
      { keys: ['G', 'P'], label: 'Go to PR Health' },
      { keys: ['G', 'C'], label: 'Go to Cost Guard' },
      { keys: ['G', 'D'], label: 'Go to Deploy Safety' },
      { keys: ['G', 'R'], label: 'Go to Rules' },
      { keys: ['G', 'A'], label: 'Go to Approvals' },
      { keys: ['G', 'L'], label: 'Go to Audit Log' },
      { keys: ['G', 'S'], label: 'Go to Settings' },
    ],
  },
  {
    title: 'Actions',
    shortcuts: [
      { keys: ['⌘', 'K'], label: 'Command palette' },
      { keys: ['⌘', '\\'], label: 'Toggle sidebar' },
      { keys: ['R'], label: 'Refresh dashboard' },
      { keys: ['?'], label: 'Show this help' },
    ],
  },
];

export function ShortcutHelp({ open, onClose }: ShortcutHelpProps) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[var(--z-dialog-backdrop)] bg-black/50"
            onClick={onClose}
          />
          <div className="fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 400, damping: 30 }}
              className="w-full max-w-md rounded-2xl border border-edge bg-surface-secondary p-6 shadow-2xl"
            >
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-sm font-semibold text-content-primary">
                  Keyboard Shortcuts
                </h2>
                <button
                  onClick={onClose}
                  className="text-content-tertiary hover:text-content-secondary transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-6">
                {shortcutGroups.map((group) => (
                  <div key={group.title}>
                    <p className="text-[11px] font-medium text-content-tertiary uppercase tracking-wider mb-3">
                      {group.title}
                    </p>
                    <div className="space-y-2">
                      {group.shortcuts.map((shortcut) => (
                        <div
                          key={shortcut.label}
                          className="flex items-center justify-between"
                        >
                          <span className="text-xs text-content-secondary">
                            {shortcut.label}
                          </span>
                          <div className="flex gap-1">
                            {shortcut.keys.map((key) => (
                              <kbd
                                key={key}
                                className="inline-flex h-5 min-w-[20px] items-center justify-center rounded border border-edge bg-surface-tertiary px-1.5 text-2xs font-mono text-content-tertiary"
                              >
                                {key}
                              </kbd>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
