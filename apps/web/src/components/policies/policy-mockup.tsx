'use client';

import { motion, useReducedMotion } from 'framer-motion';

export function PolicyMockup({ className }: { className?: string }) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      initial={reducedMotion ? undefined : { opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4, delay: 0.1 }}
      className={className}
    >
      <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4 pointer-events-none">
        <div className="flex items-center gap-2 mb-1">
          <div className="h-2.5 w-2.5 rounded-full bg-success" />
          <span className="text-sm font-medium text-content-primary flex-1">
            Require reviews for large PRs
          </span>
          <span className="text-2xs font-medium uppercase tracking-wide bg-accent/10 text-accent rounded-full px-2 py-0.5">
            Require
          </span>
        </div>
        <p className="text-2xs text-content-tertiary mb-2">PR · 4 repos · 12d ago</p>
        <div className="font-mono text-2xs text-content-tertiary mb-2 hidden md:block">
          <span className="text-content-secondary uppercase text-[10px] mr-1">IF</span>
          <span className="text-content-primary">Lines of code changed</span>
          <span className="text-accent mx-1">&gt;</span>
          <span className="text-warning">500</span>
          <span className="text-content-secondary uppercase text-[10px] mx-1">AND</span>
          <span className="text-content-primary">Review status</span>
          <span className="text-accent mx-1">=</span>
          <span className="text-warning">none</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-1.5 w-16 rounded-full bg-surface-secondary overflow-hidden">
            <div className="h-full rounded-full bg-accent" style={{ width: '94%' }} />
          </div>
          <span className="text-2xs font-mono text-content-secondary">94%</span>
          <span className="text-2xs text-content-tertiary ml-auto">142 checks</span>
        </div>
      </div>
    </motion.div>
  );
}
