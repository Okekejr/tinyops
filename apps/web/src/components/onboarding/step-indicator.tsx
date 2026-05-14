'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface StepConfig {
  label: string;
}

interface StepIndicatorProps {
  steps: StepConfig[];
  currentStep: number;
  className?: string;
}

export function StepIndicator({ steps, currentStep, className }: StepIndicatorProps) {
  const reduced = useReducedMotion();

  return (
    <nav
      className={cn('flex items-center gap-1', className)}
      role="progressbar"
      aria-valuenow={currentStep}
      aria-valuemin={1}
      aria-valuemax={steps.length}
      aria-label={`Step ${currentStep} of ${steps.length}: ${steps[currentStep - 1]?.label ?? ''}`}
    >
      {steps.map((step, i) => {
        const stepNum = i + 1;
        const isCompleted = stepNum < currentStep;
        const isCurrent = stepNum === currentStep;
        const isUpcoming = stepNum > currentStep;

        return (
          <div key={i} className="flex items-center gap-1 flex-1 last:flex-none">
            <div className="flex flex-col items-center gap-1">
              <motion.div
                className={cn(
                  'flex h-7 w-7 items-center justify-center rounded-full text-xs font-medium transition-colors duration-300 shrink-0',
                  isCompleted && 'bg-accent text-surface-primary',
                  isCurrent && 'border-2 border-accent text-accent bg-accent/10',
                  isUpcoming && 'border border-edge text-content-tertiary',
                )}
                animate={
                  isCurrent && !reduced
                    ? { scale: [1, 1.05, 1] }
                    : { scale: 1 }
                }
                transition={
                  isCurrent && !reduced
                    ? { duration: 2, repeat: Infinity, ease: 'easeInOut' }
                    : { duration: 0.3 }
                }
                aria-current={isCurrent ? 'step' : undefined}
              >
                {isCompleted ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <span>{stepNum}</span>
                )}
              </motion.div>
              <span
                className={cn(
                  'text-2xs whitespace-nowrap hidden md:block transition-colors duration-300',
                  isCurrent && 'text-accent font-medium',
                  isCompleted && 'text-content-secondary',
                  isUpcoming && 'text-content-tertiary',
                )}
              >
                {step.label}
              </span>
            </div>

            {i < steps.length - 1 && (
              <div className="flex-1 h-px mx-1 relative self-start mt-3.5">
                <div className="absolute inset-0 bg-edge" />
                <motion.div
                  className="absolute inset-y-0 left-0 bg-accent"
                  initial={{ width: '0%' }}
                  animate={{ width: isCompleted ? '100%' : '0%' }}
                  transition={{ duration: reduced ? 0 : 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
                />
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
