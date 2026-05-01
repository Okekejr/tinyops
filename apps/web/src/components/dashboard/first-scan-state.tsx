'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { Loader2, AlertTriangle, RotateCw } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import type { PackCategory } from '@tinyops/shared';

interface Zone {
  category: PackCategory;
  label: string;
  packId: string;
  healthStatus: string;
  lastActivity: string | null;
}

interface FirstScanStateProps {
  zones: Zone[];
  onRetry?: () => void;
}

const TIMEOUT_WARNING = 5 * 60 * 1000;
const TIMEOUT_ERROR = 10 * 60 * 1000;

export function FirstScanState({ zones, onRetry }: FirstScanStateProps) {
  const startTime = useRef(Date.now());
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setElapsed(Date.now() - startTime.current);
    }, 10_000);
    return () => clearInterval(interval);
  }, []);

  const isWarning = elapsed >= TIMEOUT_WARNING;
  const isError = elapsed >= TIMEOUT_ERROR;

  if (isError) {
    return (
      <div className="col-span-full rounded-xl border border-edge bg-surface-secondary p-8 text-center">
        <AlertTriangle className="h-6 w-6 text-warning mx-auto mb-3" />
        <p className="text-sm text-content-primary mb-1">Something may have gone wrong</p>
        <p className="text-xs text-content-tertiary mb-4">
          Your scan has been running for over 10 minutes.
        </p>
        <div className="flex items-center justify-center gap-3">
          <Link
            href="/settings"
            className="text-xs text-accent hover:text-accent-muted transition-colors"
          >
            Check integration status
          </Link>
          <span className="text-edge">&middot;</span>
          <a
            href="mailto:support@tinyops.cc?subject=TinyOps%20Support%20Request"
            className="text-xs text-accent hover:text-accent-muted transition-colors"
          >
            Contact support
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="col-span-full rounded-xl border border-edge bg-surface-secondary p-6">
      <div className="flex items-center gap-3 mb-5">
        <Loader2 className="h-4 w-4 text-accent animate-spin" />
        <span className="text-sm font-mono text-content-secondary">
          Running your first scan...
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
        {zones.map((zone) => {
          const hasFailed = zone.healthStatus === 'critical' && zone.lastActivity === null;

          if (hasFailed) {
            return (
              <div
                key={zone.packId}
                className="rounded-lg border border-danger/20 bg-danger/5 p-4"
              >
                <div className="flex items-center gap-2 mb-2">
                  <AlertTriangle className="h-3.5 w-3.5 text-danger" />
                  <span className="text-xs font-medium text-content-primary">{zone.label}</span>
                </div>
                <p className="text-xs text-content-tertiary mb-3">
                  Scan couldn&apos;t complete for this zone.
                </p>
                <div className="flex items-center gap-2">
                  {onRetry && (
                    <button
                      onClick={onRetry}
                      className="flex items-center gap-1 text-xs text-accent hover:text-accent-muted transition-colors"
                    >
                      <RotateCw className="h-3 w-3" />
                      Retry
                    </button>
                  )}
                  <Link
                    href={`/dashboard/${zone.packId}`}
                    className="text-xs text-accent hover:text-accent-muted transition-colors"
                  >
                    View details
                  </Link>
                </div>
              </div>
            );
          }

          return (
            <div
              key={zone.packId}
              className="rounded-lg border border-edge/50 bg-surface-tertiary/30 p-4"
            >
              <span className="text-xs font-medium text-content-secondary mb-2 block">
                {zone.label}
              </span>
              <Skeleton className="h-2 w-full rounded-full" />
            </div>
          );
        })}
      </div>

      <p className="text-xs text-content-tertiary">
        {isWarning
          ? 'Taking longer than expected. Your scan is still running — we’ll update this page automatically.'
          : 'Results usually appear within 2–3 minutes.'}
      </p>
      {isWarning && !isError && (
        <Link
          href="/settings"
          className="text-xs text-accent hover:text-accent-muted transition-colors mt-1 inline-block"
        >
          Check integration status
        </Link>
      )}
    </div>
  );
}
