'use client';

import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface InlineErrorProps {
  message: string;
  detail?: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}

export function InlineError({ message, detail, onRetry, retrying, className }: InlineErrorProps) {
  return (
    <div role="alert" className={cn('flex flex-col items-center justify-center py-12 text-center gap-3', className)}>
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary">
        <AlertTriangle className="h-4.5 w-4.5 text-content-tertiary" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-content-primary">{message}</p>
        {detail && <p className="text-xs text-content-tertiary">{detail}</p>}
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} disabled={retrying}>
          <RefreshCw className={cn('h-3.5 w-3.5', retrying && 'animate-spin')} />
          Retry
        </Button>
      )}
    </div>
  );
}
