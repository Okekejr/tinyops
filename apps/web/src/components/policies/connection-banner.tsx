'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';

type ConnectionStatus = 'connected' | 'disconnected' | 'limited' | 'loading';

export function ConnectionBanner({ className }: { className?: string }) {
  const [status, setStatus] = useState<ConnectionStatus>('loading');

  useEffect(() => {
    let cancelled = false;
    async function check() {
      try {
        const integrations = await apiClient.getIntegrations();
        const github = integrations.find((i) => {
          const integration = i as Record<string, unknown>;
          return integration.provider === 'github';
        }) as Record<string, unknown> | undefined;
        if (cancelled) return;
        if (!github || github.status !== 'active') {
          setStatus('disconnected');
        } else if (github.error) {
          setStatus('limited');
        } else {
          setStatus('connected');
        }
      } catch {
        if (!cancelled) setStatus('disconnected');
      }
    }
    check();
    return () => { cancelled = true; };
  }, []);

  if (status === 'loading' || status === 'connected') return null;

  const isDisconnected = status === 'disconnected';

  return (
    <div
      role="alert"
      className={cn(
        'flex items-center gap-3 rounded-xl px-4 py-3 text-sm',
        isDisconnected
          ? 'border border-danger/20 bg-danger/[0.03] text-content-primary'
          : 'border border-warning/20 bg-warning/[0.03] text-content-primary',
        className,
      )}
    >
      <AlertTriangle className={cn('h-4 w-4 shrink-0', isDisconnected ? 'text-danger' : 'text-warning')} />
      <p className="flex-1 text-xs">
        {isDisconnected
          ? 'GitHub connection lost. Policies are paused until reconnected.'
          : 'Your GitHub connection may not have access to all repositories. Re-authorize to grant full repo access.'}
      </p>
      <Link
        href="/integrations?highlight=github"
        className={cn(
          'text-xs font-medium transition-colors shrink-0',
          isDisconnected ? 'text-danger hover:text-danger/80' : 'text-warning hover:text-warning/80',
        )}
      >
        {isDisconnected ? 'Reconnect' : 'Re-authorize'}
      </Link>
    </div>
  );
}
