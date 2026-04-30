'use client';

import { useState, useEffect, type ReactNode } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { LogoMark } from '@/components/brand/logo';

interface DashboardRevealProps {
  children: ReactNode;
}

type RevealState = 'pending' | 'initializing' | 'revealing' | 'ready';

export function DashboardReveal({ children }: DashboardRevealProps) {
  const prefersReducedMotion = useReducedMotion();
  const [state, setState] = useState<RevealState>('pending');

  useEffect(() => {
    if (state !== 'pending') return;

    const shouldAnimate =
      !prefersReducedMotion &&
      sessionStorage.getItem('tinyops_just_onboarded') === 'true';

    setState(shouldAnimate ? 'initializing' : 'ready');
  }, [state, prefersReducedMotion]);

  useEffect(() => {
    if (state !== 'initializing') return;

    const revealTimer = setTimeout(() => {
      setState('revealing');
    }, 2000);

    return () => clearTimeout(revealTimer);
  }, [state]);

  useEffect(() => {
    if (state !== 'revealing') return;

    const readyTimer = setTimeout(() => {
      sessionStorage.removeItem('tinyops_just_onboarded');
      setState('ready');
    }, 1000);

    return () => clearTimeout(readyTimer);
  }, [state]);

  if (state === 'ready') return <>{children}</>;

  if (state === 'pending') {
    return (
      <div className="fixed inset-0 z-[60] bg-surface-primary" />
    );
  }

  return (
    <>
      <AnimatePresence>
        {state === 'initializing' && (
          <motion.div
            key="initializing-overlay"
            initial={{ opacity: 1 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.4 }}
            className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-surface-primary bg-dot-grid"
          >
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: 0.2 }}
              className="flex flex-col items-center gap-4"
            >
              <div className="animate-pulse" style={{ animationDuration: '2s' }}>
                <LogoMark size="md" />
              </div>
              <div className="flex items-center gap-1">
                <span className="font-mono text-sm text-content-secondary">
                  Initializing protection
                </span>
                <span className="flex gap-0.5">
                  {[0, 1, 2].map((i) => (
                    <motion.span
                      key={i}
                      className="h-1 w-1 rounded-full bg-accent"
                      animate={{ opacity: [0.3, 1, 0.3] }}
                      transition={{
                        duration: 1.2,
                        repeat: Infinity,
                        delay: i * 0.2,
                      }}
                    />
                  ))}
                </span>
              </div>
            </motion.div>
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                background: `radial-gradient(ellipse at 50% 50%, rgb(var(--emerald-1) / 0.15) 0%, transparent 60%)`,
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {state === 'revealing' && (
        <motion.div
          initial={{ opacity: 0, y: 12, filter: 'blur(6px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
        >
          {children}
        </motion.div>
      )}
    </>
  );
}
