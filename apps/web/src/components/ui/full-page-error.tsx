'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw, Copy, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface FullPageErrorProps {
  title?: string;
  detail?: string;
  onRetry?: () => void;
  retrying?: boolean;
  requestId?: string;
  isRecoverableError?: boolean;
}

export function FullPageError({
  title = 'Unable to load this page',
  detail = 'Try again, or check back shortly.',
  onRetry,
  retrying,
  requestId,
  isRecoverableError = true,
}: FullPageErrorProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => { headingRef.current?.focus(); }, [requestId]);

  const copyRef = () => {
    if (!requestId) return;
    navigator.clipboard.writeText(requestId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div role="alert" className="flex flex-col items-center justify-center min-h-[50vh] sm:min-h-[400px] gap-4">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-tertiary">
        <AlertTriangle className="h-5 w-5 text-content-tertiary" />
      </div>
      <div className="text-center space-y-1">
        <h2 ref={headingRef} tabIndex={-1} className="text-sm font-medium text-content-primary outline-none">{title}</h2>
        <p className="text-xs text-content-tertiary max-w-sm">{detail}</p>
      </div>
      <div className="flex items-center gap-3">
        {onRetry && (
          <Button variant="secondary" size="sm" onClick={onRetry} disabled={retrying}>
            <RefreshCw className={cn('h-3.5 w-3.5', retrying && 'animate-spin')} />
            Retry
          </Button>
        )}
      </div>
      {requestId && (
        <button
          onClick={copyRef}
          className="flex items-center gap-1.5 text-2xs text-content-tertiary font-mono hover:text-content-secondary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded px-1 -mx-1"
        >
          ref: {requestId}
          {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
        </button>
      )}
      {!isRecoverableError && (
        <p className="text-2xs text-content-tertiary">If this persists, contact support with this reference.</p>
      )}
    </div>
  );
}
