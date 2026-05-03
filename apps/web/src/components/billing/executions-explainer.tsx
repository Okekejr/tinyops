'use client';

import { Tooltip } from '@/components/ui/tooltip';

export function ExecutionsExplainer({ children }: { children?: React.ReactNode }) {
  return (
    <Tooltip content="An execution happens each time TinyOps checks one of your rules. With 3 repos and 5 rules, expect roughly 15-45 executions per day.">
      <span className="underline decoration-dotted decoration-content-tertiary/40 cursor-help">
        {children ?? 'executions'}
      </span>
    </Tooltip>
  );
}
