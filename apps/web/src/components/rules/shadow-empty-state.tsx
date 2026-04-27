'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { Eye } from 'lucide-react';

export function ShadowEmptyState() {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="flex flex-col items-center justify-center py-12 text-center"
    >
      <motion.div
        animate={reducedMotion ? {} : { scale: [1, 1.08, 1] }}
        transition={reducedMotion ? {} : { duration: 2, repeat: Infinity, ease: 'easeInOut' }}
        className="flex h-12 w-12 items-center justify-center rounded-xl bg-purple-500/10 mb-4"
      >
        <Eye className="h-5 w-5 text-purple-300" />
      </motion.div>
      <h3 className="text-sm font-semibold text-content-primary mb-1">Shadow mode is active</h3>
      <p className="text-xs text-content-tertiary max-w-xs leading-relaxed">
        This rule will evaluate on its normal schedule but won&apos;t execute actions. Shadow results will appear here.
      </p>
      <p className="text-2xs text-content-tertiary mt-3">
        Shadow evaluations count toward your daily execution limit.
      </p>
    </motion.div>
  );
}
