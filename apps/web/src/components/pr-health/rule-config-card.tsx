'use client';

import { useState, type ReactNode } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronRight, Clock } from 'lucide-react';

interface RuleConfigCardProps {
  title: string;
  description: string;
  enabled: boolean;
  status: 'live' | 'coming_soon';
  onToggle?: (enabled: boolean) => void;
  children: ReactNode;
}

export function RuleConfigCard({ title, description, enabled, status, onToggle, children }: RuleConfigCardProps) {
  const [isOpen, setIsOpen] = useState(false);
  const isComingSoon = status === 'coming_soon';

  return (
    <div className={`rounded-xl border ${isComingSoon ? 'border-edge/50 bg-surface-secondary/20' : 'border-edge bg-surface-secondary/30'}`}>
      <button
        onClick={() => !isComingSoon && setIsOpen(!isOpen)}
        className="flex w-full items-center gap-3 p-5 text-left"
        disabled={isComingSoon}
      >
        <motion.div animate={{ rotate: isOpen ? 90 : 0 }} transition={{ duration: 0.15 }}>
          <ChevronRight className={`h-4 w-4 ${isComingSoon ? 'text-content-tertiary/40' : 'text-content-tertiary'}`} />
        </motion.div>
        <div className="flex-1 min-w-0">
          <p className={`text-sm font-medium ${isComingSoon ? 'text-content-tertiary' : 'text-content-primary'}`}>
            {title}
          </p>
          <p className="text-xs text-content-tertiary">{description}</p>
        </div>
        {isComingSoon ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-surface-tertiary px-2 py-0.5 text-2xs text-content-tertiary">
            <Clock className="h-2.5 w-2.5" />
            Coming Soon
          </span>
        ) : onToggle ? (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onToggle(!enabled);
            }}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 ${
              enabled ? 'bg-accent' : 'bg-surface-tertiary'
            }`}
          >
            <motion.span
              animate={{ x: enabled ? 16 : 2 }}
              transition={{ type: 'spring', stiffness: 500, damping: 30 }}
              className="block h-4 w-4 rounded-full bg-white shadow-sm"
            />
          </button>
        ) : null}
      </button>

      <AnimatePresence>
        {isOpen && !isComingSoon && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="overflow-hidden"
          >
            <div className="px-5 pb-5 pt-0 border-t border-edge">
              <div className="pt-4">{children}</div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
