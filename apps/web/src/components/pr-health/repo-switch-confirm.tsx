'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { AlertCircle, Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';

type SwitchPhase = 'confirm' | 'switching' | 'error';

interface SwitchStep {
  label: string;
  done: boolean;
}

interface RepoSwitchConfirmProps {
  currentRepo: string;
  newRepo: string;
  onConfirm: () => void;
  onCancel: () => void;
  onSwitchingChange: (switching: boolean) => void;
}

const prefersReducedMotion =
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function RepoSwitchConfirm({
  currentRepo,
  newRepo,
  onConfirm,
  onCancel,
  onSwitchingChange,
}: RepoSwitchConfirmProps) {
  const [phase, setPhase] = useState<SwitchPhase>('confirm');
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<SwitchStep[]>([
    { label: 'Deactivating current rules', done: false },
    { label: `Activating for ${newRepo.split('/')[1] || newRepo}`, done: false },
    { label: 'Scanning open PRs', done: false },
  ]);

  useEffect(() => {
    onSwitchingChange(phase === 'switching');
  }, [phase, onSwitchingChange]);

  const handleSwitch = async () => {
    setPhase('switching');

    try {
      await apiClient.switchRepo(newRepo);
      setSteps((prev) => prev.map((s) => ({ ...s, done: true })));
      await new Promise((r) => setTimeout(r, prefersReducedMotion ? 100 : 600));
      onConfirm();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Something went wrong. Please try again.';
      setError(message);
      setPhase('error');
    }
  };

  if (phase === 'error') {
    return (
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        className="p-4"
      >
        <div className="flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
          <div className="space-y-2">
            <p className="text-sm font-medium text-content-primary">Switch failed</p>
            <p className="text-xs text-content-tertiary">{error}</p>
            <div className="flex gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={onCancel}>
                Close
              </Button>
              <Button size="sm" onClick={handleSwitch}>
                Retry
              </Button>
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  if (phase === 'switching') {
    const doneCount = steps.filter((s) => s.done).length;
    const statusText =
      doneCount === steps.length
        ? 'Switch complete'
        : `Switching repos — step ${doneCount + 1} of ${steps.length}`;

    return (
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        className="p-4 space-y-3"
      >
        <p className="text-sm font-medium text-content-primary">
          Switching to {newRepo.split('/')[1] || newRepo}...
        </p>

        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {statusText}
        </div>

        <div className="space-y-2">
          {steps.map((step, i) => (
            <motion.div
              key={step.label}
              initial={prefersReducedMotion ? false : { opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.06, duration: 0.2 }}
              className="flex items-center gap-2"
            >
              {step.done ? (
                <Check className="h-3.5 w-3.5 text-success" />
              ) : (
                <Loader2 className="h-3.5 w-3.5 text-content-tertiary animate-spin" />
              )}
              <span
                className={
                  step.done ? 'text-xs text-content-secondary' : 'text-xs text-content-tertiary'
                }
              >
                {step.label}
              </span>
            </motion.div>
          ))}
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      className="p-4 space-y-3"
    >
      <p className="text-sm font-medium text-content-primary">
        Switch to {newRepo.split('/')[1] || newRepo}?
      </p>
      <div className="space-y-1.5">
        <p className="text-xs text-content-tertiary">
          This will stop monitoring{' '}
          <span className="text-content-secondary">{currentRepo}</span>.
        </p>
        <p className="text-xs text-content-tertiary">
          Historical findings are preserved — you can switch back anytime.
        </p>
        <p className="text-xs text-warning/80">
          Custom thresholds will reset to defaults.
        </p>
        <p className="text-2xs text-content-tertiary/60 pt-0.5">
          You can switch repos once every 5 minutes.
        </p>
      </div>
      <div className="flex gap-2 pt-1">
        <Button size="sm" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={handleSwitch}>
          Switch & Scan
        </Button>
      </div>
    </motion.div>
  );
}
