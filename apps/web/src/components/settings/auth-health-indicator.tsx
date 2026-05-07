'use client';

import { useState, useEffect } from 'react';
import { apiClient } from '@/lib/api-client';

interface AuthHealthIndicatorProps {
  orgRole: string;
}

export function AuthHealthIndicator({ orgRole }: AuthHealthIndicatorProps) {
  const [status, setStatus] = useState<'healthy' | 'degraded' | 'error' | null>(null);

  useEffect(() => {
    if (orgRole !== 'owner' && orgRole !== 'admin') return;

    apiClient.getAuthHealthStatus()
      .then(res => setStatus(res.status))
      .catch(() => setStatus('error'));
  }, [orgRole]);

  if (orgRole !== 'owner' && orgRole !== 'admin') return null;
  if (!status) return null;

  if (status === 'error') {
    return (
      <div className="flex items-center gap-2 text-xs text-content-tertiary py-2">
        <span className="h-2 w-2 rounded-full bg-content-tertiary shrink-0" />
        <span>Unable to check security system status</span>
      </div>
    );
  }

  if (status === 'healthy') {
    return (
      <div className="flex items-center gap-2 text-xs text-content-tertiary py-2">
        <span className="h-2 w-2 rounded-full bg-accent shrink-0" />
        <span>All security checks operational</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 text-xs text-status-warning py-2">
      <span className="h-2 w-2 rounded-full bg-status-warning animate-pulse shrink-0" />
      <span>Session verification running on backup. Revocations may be delayed.</span>
    </div>
  );
}
