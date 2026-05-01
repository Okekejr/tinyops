'use client';

import { useState } from 'react';
import { CheckCircle2, XCircle, MinusCircle, ChevronDown } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

export interface SafetyCheck {
  name: string;
  status: 'passed' | 'failed' | 'skipped';
  detail: string;
  ruleId: string;
}

interface SafetyChecksProps {
  checks: SafetyCheck[];
  loading?: boolean;
}

const checkConfig = {
  passed: { icon: CheckCircle2, color: 'text-success' },
  failed: { icon: XCircle, color: 'text-danger' },
  skipped: { icon: MinusCircle, color: 'text-content-tertiary' },
} as const;

function CheckItem({ check }: { check: SafetyCheck }) {
  const [expanded, setExpanded] = useState(false);
  const config = checkConfig[check.status];
  const Icon = config.icon;

  return (
    <div className="py-1.5">
      <button
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="w-full flex items-center gap-2.5 text-left group focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-base rounded"
      >
        <Icon className={cn('h-4 w-4 shrink-0', config.color)} />
        <span className="text-sm text-content-primary flex-1">{check.name}</span>
        <ChevronDown className={cn('h-3 w-3 text-content-tertiary transition-transform', expanded && 'rotate-180')} />
      </button>
      {expanded && (
        <p className="text-xs text-content-tertiary mt-1 ml-6.5 pl-[26px]">{check.detail}</p>
      )}
    </div>
  );
}

export function SafetyChecks({ checks, loading }: SafetyChecksProps) {
  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <Skeleton className="h-5 w-32 mb-4" />
        {[1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-2 py-2">
            <Skeleton className="h-4 w-4 rounded-full" />
            <Skeleton className="h-3 w-40" />
          </div>
        ))}
      </div>
    );
  }

  const passed = checks.filter((c) => c.status === 'passed').length;
  const failed = checks.filter((c) => c.status === 'failed').length;

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5">
      <div className="flex items-center justify-between mb-4">
        <p className="text-xs font-medium uppercase tracking-wider text-content-tertiary">
          Safety Checks
        </p>
        <span className="text-2xs text-content-tertiary">
          {passed}/{checks.length} passing
          {failed > 0 && <span className="text-danger ml-1">({failed} failed)</span>}
        </span>
      </div>

      {checks.length === 0 ? (
        <p className="text-sm text-content-tertiary py-4 text-center">
          No safety checks configured.
        </p>
      ) : (
        <div className="divide-y divide-edge/30">
          {checks.map((check) => (
            <CheckItem key={check.ruleId} check={check} />
          ))}
        </div>
      )}
    </div>
  );
}
