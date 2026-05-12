'use client';

import { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { useValidationWarnings } from '@/hooks/use-validation-warnings';

interface ConfigDegradationBannerProps {
  onFilter: () => void;
}

export function ConfigDegradationBanner({ onFilter }: ConfigDegradationBannerProps) {
  const { degradedCount, totalCount, hasWarnings } = useValidationWarnings();
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (sessionStorage.getItem('config-banner-dismissed') === 'true') {
      setDismissed(true);
    }
  }, []);

  if (!hasWarnings || dismissed) return null;

  const text = degradedCount === 1
    ? `1 of ${totalCount} rules has a configuration issue`
    : `${degradedCount} of ${totalCount} rules have configuration issues`;

  return (
    <AnimatePresence mode="sync">
      <motion.div
        key="config-degradation-banner"
        layout
        role="status"
        initial={{ height: 0, opacity: 0 }}
        animate={{ height: 'auto', opacity: 1 }}
        exit={{ height: 0, opacity: 0 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        className="rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 flex items-center gap-3"
      >
        <span className="h-2 w-2 rounded-full bg-warning shrink-0" aria-hidden="true" />
        <div className="flex-1">
          <p className="text-sm font-medium text-content-primary">{text}</p>
          <p className="text-xs text-content-tertiary">Affected rules are skipped during evaluation</p>
        </div>
        <button onClick={onFilter} className="text-sm font-medium text-warning hover:text-warning/80 transition-colors">
          Show affected rules
        </button>
        <button
          onClick={() => { setDismissed(true); sessionStorage.setItem('config-banner-dismissed', 'true'); }}
          className="text-content-tertiary hover:text-content-secondary p-1 transition-colors"
          aria-label="Dismiss"
        >
          <X className="h-4 w-4" />
        </button>
      </motion.div>
    </AnimatePresence>
  );
}
