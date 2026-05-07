'use client';

import { useState } from 'react';
import { useOperationsHealth } from '@/contexts/operations-health-context';
import { StatusPulse } from '@/components/ui/status-pulse';
import { Tooltip } from '@/components/ui/tooltip';
import { OperationsHealthPanel } from './operations-health-panel';
import { cn } from '@/lib/utils';

interface Props {
  collapsed?: boolean;
}

export function OperationsHealthDot({ collapsed }: Props) {
  const { data, loading, error } = useOperationsHealth();
  const [panelOpen, setPanelOpen] = useState(false);

  if (loading && !data) return null;
  if (error && !data) return null;
  if (!data || data.status === 'healthy') return null;

  const pulseStatus = data.status === 'critical' ? 'critical' : 'warning';
  const label = `Operations health: ${data.status}. ${data.openCount} ${data.openCount === 1 ? 'issue needs' : 'issues need'} attention.`;

  return (
    <>
      {collapsed ? (
        <Tooltip content={label} side="right">
          <button
            onClick={() => setPanelOpen(true)}
            className="flex items-center justify-center w-full px-2 py-1.5"
            aria-label={label}
          >
            <StatusPulse status={pulseStatus} size="sm" />
          </button>
        </Tooltip>
      ) : (
        <button
          onClick={() => setPanelOpen(true)}
          className={cn(
            'flex items-center gap-2 mx-2 mt-2 px-3 py-1.5 rounded-md',
            'hover:bg-surface-secondary transition-colors duration-200 ease-in-out',
          )}
          aria-label={label}
        >
          <StatusPulse status={pulseStatus} size="sm" />
          <span className="text-xs text-content-secondary">
            {data.openCount} {data.openCount === 1 ? 'issue' : 'issues'}
          </span>
        </button>
      )}
      {panelOpen && <OperationsHealthPanel onClose={() => setPanelOpen(false)} />}
    </>
  );
}
