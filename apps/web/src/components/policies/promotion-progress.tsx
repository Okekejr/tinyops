'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface PromotionProgressProps {
  daysSinceAdvisory: number;
  daysRequired: number;
  evaluationCount: number;
  evaluationsRequired: number;
  onSimulate: () => void;
}

function getProjectionText(evaluationCount: number, evaluationsRequired: number, daysSinceAdvisory: number): string {
  if (evaluationCount === 0) return 'Waiting for first evaluation';
  if (evaluationCount < 3 || daysSinceAdvisory < 2) return 'Collecting data...';

  const evalsPerDay = evaluationCount / daysSinceAdvisory;
  const remaining = evaluationsRequired - evaluationCount;
  if (remaining <= 0) return '';

  const daysNeeded = remaining / evalsPerDay;

  if (daysNeeded > 70) return '10+ weeks at current pace';
  if (daysNeeded > 14) return `~${Math.ceil(daysNeeded / 7)} weeks at current pace`;
  if (daysNeeded > 1) return `~${Math.ceil(daysNeeded)} days at current pace`;
  return 'Less than a day at current pace';
}

export function PromotionProgress({
  daysSinceAdvisory,
  daysRequired,
  evaluationCount,
  evaluationsRequired,
  onSimulate,
}: PromotionProgressProps) {
  const reducedMotion = useReducedMotion();
  const percentage = Math.min((evaluationCount / evaluationsRequired) * 100, 100);
  const daysMet = daysSinceAdvisory >= daysRequired;
  const evalsMet = evaluationCount >= evaluationsRequired;
  const projectionText = getProjectionText(evaluationCount, evaluationsRequired, daysSinceAdvisory);

  const criteria = [
    {
      label: `7+ days observing (${Math.floor(daysSinceAdvisory)} days)`,
      met: daysMet,
      inProgress: !daysMet && daysSinceAdvisory > 0,
    },
    {
      label: `10+ evaluations (${evaluationCount} of ${evaluationsRequired})`,
      met: evalsMet,
      inProgress: !evalsMet && evaluationCount > 0,
    },
  ];

  return (
    <motion.div
      initial={reducedMotion ? {} : { opacity: 0, y: -4 }}
      animate={reducedMotion ? {} : { opacity: 1, y: 0 }}
      exit={reducedMotion ? {} : { opacity: 0, y: -4 }}
      className="rounded-xl border border-edge bg-surface-secondary/30 p-4 mb-6"
    >
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-medium text-content-secondary">Promotion progress</p>
        <span className="text-2xs text-content-tertiary">
          {evaluationCount} of {evaluationsRequired} evaluations
        </span>
      </div>

      {/* Progress bar */}
      <div className="h-2 w-full rounded-full bg-surface-secondary overflow-hidden mb-3">
        <motion.div
          className="h-full rounded-full bg-accent"
          initial={reducedMotion ? { width: `${percentage}%` } : { width: 0 }}
          animate={{ width: `${percentage}%` }}
          transition={reducedMotion ? { duration: 0 } : { duration: 0.4, ease: 'easeOut' }}
        />
      </div>

      {/* Criteria checklist */}
      <div className="space-y-1.5 mb-3">
        {criteria.map((c) => (
          <div key={c.label} className="flex items-center gap-2 text-2xs">
            <div
              className={cn(
                'h-2 w-2 rounded-full shrink-0',
                c.met ? 'bg-success' : c.inProgress ? 'bg-warning' : 'bg-content-tertiary/30',
              )}
            />
            <span className={cn(c.met ? 'text-content-tertiary' : 'text-content-secondary', c.inProgress && 'font-medium')}>
              {c.label}
            </span>
          </div>
        ))}
      </div>

      {/* Projection */}
      {projectionText && (
        <p className="text-2xs text-content-tertiary mb-3">{projectionText}</p>
      )}

      {/* Simulate CTA */}
      <Button variant="secondary" size="sm" onClick={onSimulate} className="mb-3 max-md:min-h-[44px]">
        <Play className="h-3.5 w-3.5" />
        Simulate to verify your conditions
      </Button>

      {/* Explanation */}
      <p className="text-2xs text-content-tertiary">
        After enough observation, you can promote this policy to actively warn or block PRs.
      </p>
    </motion.div>
  );
}
