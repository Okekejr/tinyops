'use client';

import { Progress } from '../ui/progress';
import { formatRelative } from '@/lib/format-time';
import type { ActiveOperation } from '@tinyops/shared';

export function ActiveOperationCard({ operation }: { operation: ActiveOperation }) {
  return (
    <div className="rounded-lg border border-edge bg-surface-secondary/30 p-3">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-xs font-medium text-content-primary">
          {operation.label}
        </span>
        <span className="text-2xs text-content-tertiary">
          {operation.completed}/{operation.total}
        </span>
      </div>
      <Progress value={operation.completed} max={operation.total} size="sm" animated />
      <div className="flex items-center justify-between mt-1.5">
        <span className="text-2xs text-content-tertiary">
          Started {formatRelative(operation.startedAt)}
        </span>
        {operation.failed > 0 && (
          <span className="text-2xs text-status-warning">
            {operation.failed} failed
          </span>
        )}
      </div>
    </div>
  );
}
