'use client';

import { useState, useEffect } from 'react';
import { X, Sparkles } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

const STORAGE_KEY = 'tinyops:health-improvement-banner-dismissed';

export function ImprovementBanner() {
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    setDismissed(localStorage.getItem(STORAGE_KEY) === 'true');
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    localStorage.setItem(STORAGE_KEY, 'true');
  };

  return (
    <AnimatePresence>
      {!dismissed && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.2 }}
          className="rounded-xl border border-accent/20 bg-accent/5 p-4 mb-4"
        >
          <div className="flex items-start gap-3">
            <Sparkles className="h-4 w-4 text-accent flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-xs text-content-primary font-medium">Improved health monitoring accuracy</p>
              <p className="text-2xs text-content-secondary mt-0.5">
                We improved how uptime is calculated. Your actual service performance hasn&apos;t changed — the numbers are now more accurate.
              </p>
            </div>
            <button
              onClick={handleDismiss}
              className="text-content-tertiary hover:text-content-secondary transition-colors"
              aria-label="Dismiss"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
