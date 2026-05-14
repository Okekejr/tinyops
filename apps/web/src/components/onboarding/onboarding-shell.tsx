'use client';

import { type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Logo } from '@/components/brand/logo';
import { cn } from '@/lib/utils';
import { StepIndicator, type StepConfig } from './step-indicator';

interface OnboardingShellProps {
  children: ReactNode;
  steps?: StepConfig[];
  currentStep?: number;
  onSkip?: () => void;
  showSkip?: boolean;
  direction?: 'forward' | 'backward';
  stepKey?: string | number;
  footer?: ReactNode;
  wide?: boolean;
}

export function OnboardingShell({
  children,
  steps,
  currentStep,
  onSkip,
  showSkip = true,
  direction = 'forward',
  stepKey,
  footer,
  wide = false,
}: OnboardingShellProps) {
  const reduced = useReducedMotion();

  const contentVariants = {
    enter: (dir: string) => ({
      opacity: 0,
      x: dir === 'forward' ? 24 : -24,
      filter: reduced ? 'blur(0px)' : 'blur(4px)',
    }),
    center: {
      opacity: 1,
      x: 0,
      filter: 'blur(0px)',
    },
    exit: (dir: string) => ({
      opacity: 0,
      x: dir === 'forward' ? -24 : 24,
      filter: reduced ? 'blur(0px)' : 'blur(4px)',
    }),
  };

  return (
    <div className="fixed inset-0 z-40 bg-surface-primary flex flex-col overflow-y-auto">
      {/* Dot grid background */}
      <div className="absolute inset-0 bg-dot-grid opacity-[0.03] pointer-events-none" />

      {/* Ambient bottom glow */}
      {!reduced && (
        <div
          className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[600px] h-[300px] pointer-events-none"
          style={{
            background: 'radial-gradient(ellipse at center, rgba(var(--emerald-4), 0.05) 0%, transparent 70%)',
            animation: 'breathe 8s ease-in-out infinite',
          }}
        />
      )}

      <div className="flex-1 flex flex-col items-center px-6 py-12 relative">
        <div className={cn('w-full', wide ? 'max-w-xl' : 'max-w-lg')}>
          {/* Header */}
          <div className="flex items-center justify-between mb-6">
            <Logo size="sm" />
            {showSkip && onSkip && (
              <button
                onClick={onSkip}
                className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
              >
                Skip setup
              </button>
            )}
          </div>

          {/* Step indicator */}
          {steps && currentStep && (
            <div className="mb-8">
              <StepIndicator steps={steps} currentStep={currentStep} />
            </div>
          )}

          {/* Content with directional transitions */}
          <AnimatePresence mode="wait" custom={direction}>
            <motion.div
              key={stepKey ?? currentStep ?? 'picker'}
              custom={direction}
              variants={reduced ? undefined : contentVariants}
              initial={reduced ? undefined : 'enter'}
              animate="center"
              exit={reduced ? undefined : 'exit'}
              transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            >
              {children}
            </motion.div>
          </AnimatePresence>

          {/* Footer navigation */}
          {footer && (
            <div className="mt-8 pt-6">
              {footer}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
