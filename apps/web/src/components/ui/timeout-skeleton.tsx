'use client';

import { useEffect, useState } from 'react';

export function TimeoutSkeleton({ children, timeoutMs = 10_000 }: { children: React.ReactNode; timeoutMs?: number }) {
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), timeoutMs);
    return () => clearTimeout(timer);
  }, [timeoutMs]);

  if (timedOut) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-content-secondary" aria-busy="false">
        <p className="text-sm mb-3">Taking longer than usual — check your connection</p>
        <button
          onClick={() => window.location.reload()}
          className="text-sm text-accent hover:text-accent-muted transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  return <div aria-busy="true">{children}</div>;
}
