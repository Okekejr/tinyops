'use client';

import { apiClient } from '@/lib/api-client';
import { usePoll } from '@/hooks/use-poll';
import { StatusPulse } from '@/components/ui/status-pulse';

interface AuthHealthIndicatorProps {
  orgRole: string;
}

export function AuthHealthIndicator({ orgRole }: AuthHealthIndicatorProps) {
  const isAdmin = orgRole === 'owner' || orgRole === 'admin';

  const { data: revocationHealth } = usePoll(
    () => apiClient.getAuthHealthStatus(),
    60_000,
    isAdmin,
  );

  const { data: cleanupHealth } = usePoll(
    () => apiClient.getCleanupHealth(),
    60_000,
    isAdmin,
  );

  if (!isAdmin) return null;
  if (!revocationHealth && !cleanupHealth) return null;

  return (
    <div className="space-y-1.5 py-2">
      {revocationHealth && (
        <div className="flex items-center gap-2 text-xs text-content-tertiary">
          <StatusPulse
            status={revocationHealth.status === 'healthy' ? 'active' : revocationHealth.status === 'degraded' ? 'warning' : 'inactive'}
            size="sm"
          />
          <span>
            {revocationHealth.status === 'healthy'
              ? 'All security checks operational'
              : revocationHealth.status === 'degraded'
                ? 'Session verification running on backup. Revocations may be delayed.'
                : 'Unable to check security system status'}
          </span>
        </div>
      )}

      {cleanupHealth && (
        <div className="flex items-center gap-2 text-xs text-content-tertiary">
          <StatusPulse
            status={cleanupHealth.status === 'operational' ? 'active' : cleanupHealth.status === 'delayed' ? 'warning' : 'inactive'}
            size="sm"
          />
          <span>
            {cleanupHealth.status === 'operational'
              ? `Session cleanup operational${cleanupHealth.lastCleaned !== null ? ` — ${cleanupHealth.lastCleaned} cleaned` : ''}`
              : cleanupHealth.status === 'delayed'
                ? 'Session cleanup delayed — expiration may take longer than normal'
                : 'Session cleanup status unavailable'}
          </span>
        </div>
      )}
    </div>
  );
}
