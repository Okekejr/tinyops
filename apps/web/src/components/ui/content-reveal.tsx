'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { revealStructural } from '@/lib/motion-presets';

interface ContentRevealProps {
  loading: boolean;
  skeleton: React.ReactNode;
  children: React.ReactNode;
}

export function ContentReveal({ loading, skeleton, children }: ContentRevealProps) {
  const reducedMotion = useReducedMotion();

  if (reducedMotion) {
    return <>{loading ? skeleton : children}</>;
  }

  return (
    <AnimatePresence mode="wait">
      {loading ? (
        <motion.div
          key="skeleton"
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
        >
          {skeleton}
        </motion.div>
      ) : (
        <motion.div
          key="content"
          initial={revealStructural.hidden}
          animate={revealStructural.visible}
          transition={revealStructural.visible.transition}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
