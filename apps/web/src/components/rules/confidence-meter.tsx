'use client';

import { useState } from 'react';
import { Zap } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { formatRelative } from '@/lib/format-time';

interface ConfidenceMeterProps {
  successCount: number;
  evaluationCount: number;
  requiredRuns: number;
  lastShadowRun: string | null;
  readyToGoLive: boolean;
  onGoLive: () => void;
}

function formatTimeAgoNullable(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  return formatRelative(dateStr);
}

const dim = 80;
const stroke = 6;
const radius = (dim - stroke) / 2;
const circumference = 2 * Math.PI * radius;

export function ConfidenceMeter({
  successCount,
  evaluationCount,
  requiredRuns,
  lastShadowRun,
  readyToGoLive,
  onGoLive,
}: ConfidenceMeterProps) {
  const reducedMotion = useReducedMotion();
  const [showGoLiveConfirm, setShowGoLiveConfirm] = useState(false);
  const progress = Math.min(successCount / requiredRuns, 1);
  const dashOffset = circumference * (1 - progress);
  const isStalled = evaluationCount > requiredRuns * 3 && successCount < requiredRuns;
  const strokeColor = readyToGoLive ? 'rgb(var(--success))' : 'rgb(168 85 247)';
  const trackColor = 'rgb(var(--bg-tertiary))';

  let statusText: string;
  if (readyToGoLive) {
    statusText = 'Ready to go live';
  } else if (evaluationCount === 0) {
    statusText = 'Waiting for first check...';
  } else if (successCount === 0 && evaluationCount > 0) {
    statusText = `Checked ${evaluationCount} times, condition hasn't matched yet`;
  } else {
    statusText = `${successCount} / ${requiredRuns} successful runs`;
  }

  return (
    <div className="rounded-xl border border-purple-500/20 bg-surface-secondary/30 p-5">
      <div className="flex items-center gap-4">
        <div
          className="relative shrink-0"
          style={{ width: dim, height: dim }}
          role="progressbar"
          aria-valuenow={successCount}
          aria-valuemin={0}
          aria-valuemax={requiredRuns}
          aria-label={`Watch confidence: ${successCount} of ${requiredRuns} successful runs`}
        >
          <svg width={dim} height={dim} className="-rotate-90">
            <motion.circle
              cx={dim / 2}
              cy={dim / 2}
              r={radius}
              fill="none"
              stroke={trackColor}
              strokeWidth={stroke}
              animate={
                evaluationCount === 0 && !reducedMotion
                  ? { opacity: [0.3, 0.6, 0.3] }
                  : { opacity: 1 }
              }
              transition={
                evaluationCount === 0 && !reducedMotion
                  ? { duration: 2, repeat: Infinity, ease: 'easeInOut' }
                  : { duration: 0.3 }
              }
            />
            <motion.circle
              cx={dim / 2}
              cy={dim / 2}
              r={radius}
              fill="none"
              stroke={strokeColor}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={circumference}
              initial={{ strokeDashoffset: circumference }}
              animate={{ strokeDashoffset: dashOffset }}
              transition={reducedMotion ? { duration: 0 } : { duration: 0.8, ease: 'easeOut' }}
            />
          </svg>
          <span className="absolute inset-0 flex items-center justify-center text-sm font-bold font-mono text-purple-300">
            {successCount}/{requiredRuns}
          </span>
        </div>

        <div className="flex-1 min-w-0">
          <p className="text-sm text-content-primary">{statusText}</p>
          <p className="text-xs text-content-tertiary mt-0.5">
            Last run: {formatTimeAgoNullable(lastShadowRun)}
          </p>
          {isStalled && (
            <p className="text-xs text-warning mt-2">
              Your condition may be too restrictive. It&apos;s been evaluated {evaluationCount} times but only matched {successCount} times.
            </p>
          )}
        </div>
      </div>

      <AnimatePresence>
        {readyToGoLive && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 24 }}
            className="overflow-hidden"
          >
            <Button
              className="w-full mt-4 bg-success hover:bg-success/90 text-white"
              onClick={() => setShowGoLiveConfirm(true)}
            >
              <Zap className="h-3.5 w-3.5 mr-1.5" />
              Go Live
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmationModal
        open={showGoLiveConfirm}
        title="Promote to live?"
        description="This rule will start executing real actions. You can switch back to shadow mode at any time."
        confirmLabel="Go Live"
        subtext={null}
        variant="warning"
        onConfirm={() => { onGoLive(); setShowGoLiveConfirm(false); }}
        onCancel={() => setShowGoLiveConfirm(false)}
      />
    </div>
  );
}
