'use client';

import { useState, useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useRepoContext } from '@/contexts/repo-context';

export function RepoTransitionOverlay() {
  const { activeRepo } = useRepoContext();
  const [show, setShow] = useState(false);
  const prevRepo = useRef(activeRepo);
  const mounted = useRef(false);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (prevRepo.current !== activeRepo) {
      prevRepo.current = activeRepo;
      if (prefersReducedMotion) return;
      setShow(true);
      const timer = setTimeout(() => setShow(false), 300);
      return () => clearTimeout(timer);
    }
  }, [activeRepo, prefersReducedMotion]);

  if (!show) return null;

  return (
    <motion.div
      initial={{ opacity: 0.12 }}
      animate={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
      className="absolute inset-0 z-10 bg-accent/5 pointer-events-none rounded-xl"
    />
  );
}
