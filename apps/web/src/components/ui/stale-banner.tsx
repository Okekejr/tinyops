'use client';

import { Button } from '@/components/ui/button';

interface StaleBannerProps {
  onRetry: () => void;
  retrying?: boolean;
}

export function StaleBanner({ onRetry, retrying }: StaleBannerProps) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col sm:flex-row items-start sm:items-center justify-between px-4 py-2 rounded-lg bg-warning/5 border border-warning/15 mb-4 gap-2 sm:gap-0">
      <div className="flex items-center gap-2">
        <div className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse" />
        <span className="text-2xs text-content-tertiary">
          Showing cached data — connection interrupted
        </span>
      </div>
      <Button variant="ghost" size="sm" onClick={onRetry} disabled={retrying} className="text-2xs h-auto py-0.5 px-2">
        {retrying ? 'Retrying...' : 'Retry now'}
      </Button>
    </div>
  );
}
