'use client';

import type { HealthScore } from '@/lib/pr-health';

interface RuleActivityProps {
  breakdown: HealthScore['breakdown'];
}

const ruleLabels: { key: keyof HealthScore['breakdown']; label: string }[] = [
  { key: 'stale', label: 'Stale PR' },
  { key: 'oversized', label: 'Oversized' },
  { key: 'missingTests', label: 'No Tests' },
];

export function RuleActivity({ breakdown }: RuleActivityProps) {
  const maxCount = Math.max(breakdown.stale, breakdown.oversized, breakdown.missingTests, 1);

  return (
    <div className="space-y-3">
      {ruleLabels.map(({ key, label }) => {
        const count = breakdown[key];
        const pct = (count / maxCount) * 100;

        return (
          <div key={key} className="flex items-center gap-3">
            <span className="text-xs text-content-secondary w-20 shrink-0">{label}</span>
            <div className="flex-1 h-2 rounded-full bg-surface-tertiary overflow-hidden">
              <div
                className="h-full rounded-full bg-accent transition-all duration-500"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="text-xs font-mono text-content-tertiary w-6 text-right">{count}</span>
          </div>
        );
      })}
    </div>
  );
}
