'use client';

import { useEffect, useRef } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    console.error(error);
    headingRef.current?.focus();
  }, [error]);

  return (
    <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10">
        <AlertTriangle className="h-6 w-6 text-danger" />
      </div>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-base font-semibold text-content-primary outline-none"
      >
        Unexpected error loading this page
      </h2>
      <p className="text-sm text-content-secondary text-center max-w-sm">
        Try again or return to the dashboard.
      </p>
      <div className="flex gap-3">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => (window.location.href = '/dashboard')}
        >
          Go to Dashboard
        </Button>
        <Button size="sm" onClick={reset}>
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </Button>
      </div>
      {error.digest && (
        <p className="text-2xs text-content-tertiary font-mono">
          ref: {error.digest}
        </p>
      )}
    </div>
  );
}
