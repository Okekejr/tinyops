'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';

interface BillingToggleProps {
  annual: boolean;
  setAnnual: (annual: boolean) => void;
}

export function BillingToggle({ annual, setAnnual }: BillingToggleProps) {
  return (
    <div className="inline-flex items-center gap-3">
      <div className="relative inline-flex rounded-full bg-surface-secondary border border-edge p-1">
        <motion.div
          layoutId="billing-indicator"
          className="absolute top-1 bottom-1 rounded-full bg-accent/15 border border-accent/30"
          style={{ width: annual ? 86 : 80, left: annual ? 84 : 4 }}
          transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
        />
        <button
          onClick={() => setAnnual(false)}
          aria-pressed={!annual}
          className={cn(
            'relative z-10 rounded-full px-4 py-1.5 text-sm font-medium transition-colors',
            !annual ? 'text-content-primary' : 'text-content-tertiary hover:text-content-secondary',
          )}
        >
          Monthly
        </button>
        <button
          onClick={() => setAnnual(true)}
          aria-pressed={annual}
          className={cn(
            'relative z-10 rounded-full px-4 py-1.5 text-sm font-medium transition-colors',
            annual ? 'text-content-primary' : 'text-content-tertiary hover:text-content-secondary',
          )}
        >
          Annual
        </button>
      </div>

      <AnimatePresence>
        {annual && (
          <motion.span
            initial={{ opacity: 0, scale: 0.8, x: -8 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={{ opacity: 0, scale: 0.8, x: -8 }}
            className="rounded-full bg-accent/10 border border-accent/20 px-2.5 py-1 text-2xs font-medium text-accent"
          >
            Save 2 months free
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}
