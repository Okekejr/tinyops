'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Shield, X } from 'lucide-react';

import { apiClient } from '@/lib/api-client';
import { logger } from '@/lib/logger';

export function WebhookSecurityBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && sessionStorage.getItem('tinyops:webhook-banner-dismissed')) {
      return;
    }

    apiClient.getPolicyWebhookStatus()
      .then((status) => {
        if (status.migrationMode) {
          setVisible(true);
        }
      })
      .catch((err) => { logger.error('Failed to load webhook security advisory', { err }); });
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    sessionStorage.setItem('tinyops:webhook-banner-dismissed', '1');
  };

  return (
    <div role="alert" className="mb-4 rounded-lg bg-warning/5 border border-warning/20 px-4 py-3 flex items-start gap-3">
      <Shield className="h-4 w-4 text-warning shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="text-xs text-content-secondary">
          Webhook signature verification is not configured. Policy evaluations are accepted without authentication.
        </p>
        <Link
          href="/settings?tab=security"
          className="inline-block mt-1 text-xs text-accent hover:underline"
        >
          Configure in Settings
        </Link>
      </div>
      <button onClick={dismiss} className="p-0.5 rounded-md hover:bg-surface-tertiary transition-colors shrink-0">
        <X className="h-3.5 w-3.5 text-content-tertiary" />
      </button>
    </div>
  );
}
