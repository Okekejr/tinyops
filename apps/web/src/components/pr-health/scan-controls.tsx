'use client';

import { Check, RefreshCw } from 'lucide-react';
import { IconButton } from '@/components/ui/icon-button';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';
import { formatDuration } from '@/lib/format-duration';
import type { StallLevel } from '@/hooks/use-pr-scan-polling';

interface ScanControlsProps {
  refreshing: boolean;
  scanInProgress: boolean;
  scanStartedAt: string | null;
  scanTtlExpiresAt: string | null;
  scanStalled: boolean;
  stallLevel: StallLevel;
  scanPartial: boolean;
  justCompleted: boolean;
  canManage: boolean;
  lastScannedAt: string | null;
  monitoringBroken: boolean;
  onRefresh: () => void;
  onForceCancel: () => Promise<void>;
  onResetStall: () => void;
}

export function ScanControls({
  refreshing,
  scanInProgress,
  scanStartedAt,
  scanTtlExpiresAt,
  stallLevel,
  justCompleted,
  canManage,
  lastScannedAt,
  monitoringBroken,
  onRefresh,
}: ScanControlsProps) {
  const isStaleData = lastScannedAt && monitoringBroken
    && (Date.now() - new Date(lastScannedAt).getTime()) > 24 * 60 * 60 * 1000;

  return (
    <div className="flex items-center gap-3">
      {lastScannedAt && !scanInProgress && (
        <div className="flex items-center gap-1.5 text-2xs text-content-tertiary">
          <span className={cn(
            'h-1.5 w-1.5 rounded-full',
            isStaleData ? 'bg-warning animate-pulse' : 'bg-success animate-pulse'
          )} />
          <span className={isStaleData ? 'text-warning' : undefined}>
            Last scanned: {formatRelative(lastScannedAt)}
          </span>
        </div>
      )}

      {scanInProgress && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "flex items-center gap-2 text-sm text-content-secondary",
            stallLevel !== 'none' && "text-amber-400"
          )}
        >
          <RefreshCw className={cn("h-3.5 w-3.5 animate-spin", stallLevel !== 'none' && "text-amber-400")} />
          <span>
            Scanning{scanStartedAt ? ` — ${formatRelative(scanStartedAt)}` : '...'}
          </span>
          {scanTtlExpiresAt && (
            <span className="text-2xs text-content-tertiary">
              auto-stops {formatDuration(Math.max(0, new Date(scanTtlExpiresAt).getTime() - Date.now()))}
            </span>
          )}
        </div>
      )}

      <IconButton
        icon={
          justCompleted
            ? <Check className="h-3.5 w-3.5 text-success animate-in zoom-in-50 duration-200" />
            : <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        }
        label={!canManage ? 'Admin or owner role required to refresh' : 'Refresh scan'}
        variant="ghost"
        onClick={onRefresh}
        disabled={refreshing || !canManage}
        className={!canManage ? 'opacity-50 cursor-not-allowed' : undefined}
      />
    </div>
  );
}
