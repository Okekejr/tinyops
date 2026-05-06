'use client';

import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useRef, type ReactNode } from 'react';
import { timing } from './motion';

interface PaginatedContentProps {
  page: number;
  children: ReactNode;
  className?: string;
}

export function PaginatedContent({ page, children, className }: PaginatedContentProps) {
  const prevPage = useRef(page);
  const prefersReducedMotion = useReducedMotion();

  const direction = page !== prevPage.current
    ? (page > prevPage.current ? 1 : -1)
    : 1;

  if (page !== prevPage.current) {
    prevPage.current = page;
  }

  if (prefersReducedMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={page}
        initial={{ opacity: 0, x: direction * 16 }}
        animate={{ opacity: 1, x: 0, transition: timing.standard }}
        exit={{ opacity: 0, x: direction * -16, transition: timing.exit }}
        className={className}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
