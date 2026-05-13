'use client';

import { useRef, useEffect, useState } from 'react';
import { Check, X, Loader2, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

interface RecoveryTimelineProps {
  timeline: {
    paymentFailedAt: string | null;
    paymentRecoveredAt: string | null;
    rulesRestoringAt: string | null;
    rulesRestoredAt: string | null;
    failedAt: string | null;
  };
}

type StepStatus = 'complete' | 'active' | 'failed' | 'pending';

interface Step {
  label: string;
  status: StepStatus;
  timestamp: string | null;
}

function getSteps(timeline: RecoveryTimelineProps['timeline']): Step[] {
  const steps: Step[] = [];

  steps.push({
    label: 'Payment failed',
    status: timeline.paymentFailedAt ? 'complete' : 'pending',
    timestamp: timeline.paymentFailedAt,
  });

  steps.push({
    label: 'Payment recovered',
    status: timeline.paymentRecoveredAt ? 'complete' : 'pending',
    timestamp: timeline.paymentRecoveredAt,
  });

  if (timeline.failedAt) {
    steps.push({
      label: 'Rules restoring',
      status: 'complete',
      timestamp: timeline.rulesRestoringAt,
    });
    steps.push({
      label: 'Restoration failed',
      status: 'failed',
      timestamp: timeline.failedAt,
    });
  } else if (timeline.rulesRestoredAt) {
    steps.push({
      label: 'Rules restoring',
      status: 'complete',
      timestamp: timeline.rulesRestoringAt,
    });
    steps.push({
      label: 'Fully restored',
      status: 'complete',
      timestamp: timeline.rulesRestoredAt,
    });
  } else if (timeline.rulesRestoringAt) {
    steps.push({
      label: 'Rules restoring',
      status: 'active',
      timestamp: timeline.rulesRestoringAt,
    });
    steps.push({
      label: 'Fully restored',
      status: 'pending',
      timestamp: null,
    });
  } else {
    steps.push({
      label: 'Rules restoring',
      status: 'pending',
      timestamp: null,
    });
    steps.push({
      label: 'Fully restored',
      status: 'pending',
      timestamp: null,
    });
  }

  return steps;
}

function StepDot({ status }: { status: StepStatus }) {
  const base = 'w-4 h-4 rounded-full flex items-center justify-center shrink-0';
  switch (status) {
    case 'complete':
      return (
        <div className={cn(base, 'bg-status-success-subtle text-status-success')}>
          <Check className="w-3 h-3" />
        </div>
      );
    case 'active':
      return (
        <div className={cn(base, 'bg-status-warning-subtle text-status-warning animate-pulse')}>
          <Loader2 className="w-3 h-3 animate-spin" />
        </div>
      );
    case 'failed':
      return (
        <div className={cn(base, 'bg-status-danger-subtle text-status-danger')}>
          <X className="w-3 h-3" />
        </div>
      );
    default:
      return (
        <div className={cn(base, 'bg-bg-raised/20 text-text-placeholder')}>
          <div className="w-1.5 h-1.5 rounded-full bg-current" />
        </div>
      );
  }
}

function StepConnector({ completed }: { completed: boolean }) {
  return (
    <div className={cn(
      'flex-1 h-0.5 min-w-[16px]',
      completed ? 'bg-status-success/40' : 'bg-line-subtle/20',
    )} />
  );
}

function formatTimestamp(ts: string | null): string {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) +
    ' at ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function RecoveryTimeline({ timeline }: RecoveryTimelineProps) {
  const [expanded, setExpanded] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const steps = getSteps(timeline);

  const isFullyRestored = !!timeline.rulesRestoredAt;
  const hasFailed = !!timeline.failedAt;

  useEffect(() => {
    const key = `recovery-timeline-dismissed:${timeline.paymentFailedAt}`;
    if (sessionStorage.getItem(key)) setDismissed(true);
  }, [timeline.paymentFailedAt]);

  const handleDismiss = () => {
    const key = `recovery-timeline-dismissed:${timeline.paymentFailedAt}`;
    sessionStorage.setItem(key, '1');
    setDismissed(true);
  };

  if (dismissed && isFullyRestored) return null;

  const primaryMessage = hasFailed
    ? 'Some rules could not be automatically restored'
    : isFullyRestored
      ? `Rules restored on ${formatTimestamp(timeline.rulesRestoredAt)}`
      : 'Your rules are being restored automatically';

  return (
    <div
      ref={containerRef}
      className="rounded-lg border border-line-subtle bg-bg-raised/5 p-4 space-y-3"
      role="region"
      aria-label="Billing recovery timeline"
    >
      <div className="flex items-center justify-between">
        <p className={cn(
          'text-sm font-medium',
          hasFailed ? 'text-status-danger' : isFullyRestored ? 'text-status-success' : 'text-status-warning',
        )}>
          {primaryMessage}
        </p>
        <div className="flex items-center gap-2">
          {isFullyRestored && (
            <button
              onClick={handleDismiss}
              className="text-text-placeholder hover:text-text-secondary transition-colors"
              aria-label="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={() => setExpanded(!expanded)}
            className="text-text-placeholder hover:text-text-secondary transition-colors"
            aria-label={expanded ? 'Collapse timeline' : 'Expand timeline'}
          >
            <ChevronDown className={cn('w-4 h-4 transition-transform', expanded && 'rotate-180')} />
          </button>
        </div>
      </div>

      {expanded && (
        <>
          {/* Desktop: horizontal */}
          <div className="hidden sm:flex items-center gap-1" role="progressbar" aria-valuenow={steps.filter(s => s.status === 'complete').length} aria-valuemax={steps.length}>
            {steps.map((step, i) => (
              <div key={step.label} className="contents">
                <div className="flex flex-col items-center gap-1 min-w-0">
                  <StepDot status={step.status} />
                  <span className="text-[10px] text-text-tertiary whitespace-nowrap">{step.label}</span>
                  {step.timestamp && (
                    <span className="text-[9px] text-text-placeholder">{formatTimestamp(step.timestamp)}</span>
                  )}
                </div>
                {i < steps.length - 1 && (
                  <StepConnector completed={steps[i + 1].status === 'complete' || steps[i + 1].status === 'failed'} />
                )}
              </div>
            ))}
          </div>

          {/* Mobile: vertical */}
          <div className="sm:hidden space-y-3">
            {steps.map((step, i) => (
              <div key={step.label} className="flex items-start gap-3">
                <div className="flex flex-col items-center">
                  <StepDot status={step.status} />
                  {i < steps.length - 1 && (
                    <div className={cn(
                      'w-0.5 h-6 mt-1',
                      steps[i + 1].status === 'complete' || steps[i + 1].status === 'failed'
                        ? 'bg-status-success/40'
                        : 'bg-line-subtle/20',
                    )} />
                  )}
                </div>
                <div className="flex flex-col">
                  <span className="text-xs text-text-secondary">{step.label}</span>
                  {step.timestamp && (
                    <span className="text-[10px] text-text-placeholder">{formatTimestamp(step.timestamp)}</span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {hasFailed && (
            <Button
              variant="secondary"
              size="sm"
              className="mt-2"
              onClick={() => document.getElementById('rule-restoration-card')?.scrollIntoView({ behavior: 'smooth' })}
            >
              Restore rules manually
            </Button>
          )}
        </>
      )}
    </div>
  );
}
