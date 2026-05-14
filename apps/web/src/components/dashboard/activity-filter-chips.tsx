'use client';

import { cn } from '@/lib/utils';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'policy', label: 'Policies' },
  { key: 'approval', label: 'Approvals' },
  { key: 'team', label: 'Team' },
  { key: 'rule', label: 'Rules' },
  { key: 'integration', label: 'Integrations' },
  { key: 'freeze', label: 'Freezes' },
] as const;

interface Props {
  active: string;
  onChange: (filter: string) => void;
}

export function ActivityFilterChips({ active, onChange }: Props) {
  return (
    <div
      role="toolbar"
      aria-label="Filter activity by category"
      className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide"
    >
      {FILTERS.map((f) => (
        <button
          key={f.key}
          onClick={() => onChange(f.key)}
          aria-pressed={active === f.key}
          className={cn(
            'px-2.5 py-1 rounded-full text-2xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0',
            active === f.key
              ? 'bg-accent/10 text-accent'
              : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-tertiary/50',
          )}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}
