'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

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
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
