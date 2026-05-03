'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface TimeoutSkeletonProps {
  children: React.ReactNode;
  timeoutMs?: number;
  message?: string;
  suggestion?: string;
  messages?: string[];
  onRetry?: () => void;
  suggestionAction?: { label: string; onClick: () => void };
}

export function TimeoutSkeleton({
  children,
  timeoutMs = 10_000,
  message,
  suggestion,
  messages,
  onRetry,
  suggestionAction,
}: TimeoutSkeletonProps) {
  const [stage, setStage] = useState<'loading' | 'slow' | 'timeout'>('loading');
  const [msgIndex, setMsgIndex] = useState(0);

  useEffect(() => {
    const slowTimer = setTimeout(() => setStage('slow'), Math.floor(timeoutMs * 0.5));
    const timeoutTimer = setTimeout(() => setStage('timeout'), timeoutMs);
    return () => {
      clearTimeout(slowTimer);
      clearTimeout(timeoutTimer);
    };
  }, [timeoutMs]);

  useEffect(() => {
    if (stage !== 'slow' || !messages?.length) return;
    const interval = setInterval(
      () => setMsgIndex((i) => (i + 1) % messages.length),
      2000,
    );
    return () => clearInterval(interval);
  }, [stage, messages]);

  if (stage === 'timeout') {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-8" aria-busy="false">
        <AlertTriangle className="h-5 w-5 text-warning" />
        <p className="text-sm text-content-secondary">
          {message ?? 'This is taking longer than expected. Large datasets need more processing time.'}
        </p>
        {suggestion && (
          <p className="text-xs text-content-tertiary">{suggestion}</p>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={onRetry ?? (() => window.location.reload())}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
          {suggestionAction && (
            <Button variant="ghost" size="sm" onClick={suggestionAction.onClick}>
              {suggestionAction.label}
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (stage === 'slow') {
    return (
      <div aria-busy="true">
        {children}
        <p className="text-center text-xs text-content-tertiary mt-2 animate-pulse" aria-live="polite">
          {messages?.length ? messages[msgIndex] : 'Processing your data...'}
        </p>
      </div>
    );
  }

  return <div aria-busy="true">{children}</div>;
}
