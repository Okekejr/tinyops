'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { OnboardingProgress } from '@/lib/onboarding-persistence';

interface ResumeBannerProps {
  progress: OnboardingProgress;
  onResume: () => void;
  onStartFresh: () => void;
}

export function ResumeBanner({ progress, onResume, onStartFresh }: ResumeBannerProps) {
  const shouldReduceMotion = useReducedMotion();
  const { meta } = progress;
  const buttonLabel = meta.packName.length <= 20
    ? `Continue ${meta.packName}`
    : 'Continue setup';

  return (
    <motion.div
      initial={shouldReduceMotion ? undefined : { opacity: 0, y: -8, filter: 'blur(6px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      exit={shouldReduceMotion ? undefined : { opacity: 0, filter: 'blur(4px)' }}
      transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      className="rounded-xl border border-accent/20 bg-accent/[0.03] glow-accent p-3 sm:p-4 mb-8"
      role="status"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/10 shrink-0 mt-0.5">
          <ArrowRight className="h-4 w-4 text-accent" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-content-primary">
            You left off on {meta.packName} (Step {meta.currentStep} of {meta.totalSteps})
          </p>
          <p className="text-xs text-content-tertiary mt-0.5">
            {meta.stepLabel}
          </p>
          {meta.completedSummary && (
            <p className="text-xs text-content-tertiary mt-0.5">
              {meta.completedSummary}
            </p>
          )}
          <div className="flex flex-col gap-1 mt-3">
            <Button size="sm" onClick={onResume}>
              {buttonLabel}
            </Button>
            <div>
              <button
                onClick={onStartFresh}
                className="text-xs text-content-tertiary hover:text-content-secondary transition-colors py-2"
              >
                Start fresh
              </button>
              <p className="text-2xs text-content-tertiary">
                Resets your setup choices. Connections and policies stay.
              </p>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
