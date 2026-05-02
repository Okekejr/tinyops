'use client';

import { useRef, useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ScanInterruptedCardProps {
  scanned: number;
  total: number;
  onRestart: () => void;
  onViewResults?: () => void;
  context?: 'onboarding' | 'dashboard';
  onSkip?: () => void;
}

export function ScanInterruptedCard({
  scanned,
  total,
  onRestart,
  onViewResults,
  context,
  onSkip,
}: ScanInterruptedCardProps) {
  const restartRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    restartRef.current?.focus();
  }, []);

  return (
    <div role="alert" className="text-center py-8">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-warning/10 border border-warning/20 mx-auto mb-3">
        <AlertTriangle className="h-5 w-5 text-warning" />
      </div>
      <p className="text-sm font-medium text-content-primary mb-1">
        Scan interrupted
      </p>
      <p className="text-xs text-content-tertiary mb-1 max-w-xs mx-auto">
        {scanned > 0
          ? `Checked ${scanned} of ${total} repositories before the connection was lost.`
          : 'The scan was interrupted before it could begin checking repositories.'}
      </p>
      <p className="text-xs text-content-tertiary mb-4 max-w-xs mx-auto">
        This happens occasionally during service updates. Your data and settings are safe.
        {scanned > 0 && ' Restarting will scan all repositories again.'}
      </p>
      <div className="flex items-center justify-center gap-2">
        <Button ref={restartRef} size="sm" onClick={onRestart}>
          Restart scan
        </Button>
        {onViewResults && scanned > 0 && (
          <Button size="sm" variant="ghost" onClick={onViewResults}>
            View partial results
          </Button>
        )}
        {context === 'onboarding' && onSkip && (
          <Button size="sm" variant="ghost" onClick={onSkip}>
            Skip for now
          </Button>
        )}
      </div>
    </div>
  );
}
