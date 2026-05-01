'use client';

import { ShieldCheck } from 'lucide-react';
import type { Period } from '@/components/dashboard/period-toggle';

interface PackDataStateProps {
  totalExecutions: number;
  failures: number;
  period: Period;
}

export function PackDataState({ totalExecutions, failures, period }: PackDataStateProps) {
  if (totalExecutions === 0) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-6 text-center">
        <p className="text-sm text-content-tertiary">
          No activity in the last {period}. Try selecting a longer time range.
        </p>
      </div>
    );
  }

  if (failures === 0) {
    return (
      <div className="rounded-xl border border-success/20 bg-success/5 p-4 text-center">
        <ShieldCheck className="h-5 w-5 text-success mx-auto mb-2" />
        <p className="text-sm text-content-secondary">
          No alerts. All checks passing.
        </p>
      </div>
    );
  }

  return null;
}
