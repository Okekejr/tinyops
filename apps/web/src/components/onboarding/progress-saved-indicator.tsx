'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';

interface ProgressSavedIndicatorProps {
  savedAt: number | null;
}

export function ProgressSavedIndicator({ savedAt }: ProgressSavedIndicatorProps) {
  const [visible, setVisible] = useState(false);
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    if (!savedAt) return;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), 1500);
    return () => clearTimeout(timer);
  }, [savedAt]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.p
          initial={shouldReduceMotion ? undefined : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={shouldReduceMotion ? undefined : { opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="text-2xs text-content-tertiary"
          aria-live="polite"
        >
          Progress saved
        </motion.p>
      )}
    </AnimatePresence>
  );
}
