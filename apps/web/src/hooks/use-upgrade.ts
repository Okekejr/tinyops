'use client';

import { useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { getPriceId, type BillingPeriod } from '@/lib/price-ids';
import type { PlanType } from '@tinyops/shared';

export interface UpgradeIntent {
  action: 'create-rule' | 'connect-repo' | 'add-integration' | 'add-member';
  returnPath: string;
  context?: Record<string, string>;
}

export function useUpgrade() {
  const [loading, setLoading] = useState<string | null>(null);

  const upgrade = async (
    plan: Exclude<PlanType, 'free'>,
    period: BillingPeriod = 'monthly',
    returnIntent?: UpgradeIntent,
  ) => {
    const priceId = getPriceId(plan, period);
    if (!priceId) {
      showErrorToast(new Error('Billing is not configured. Contact support.'));
      return;
    }
    setLoading(plan);

    if (returnIntent) {
      localStorage.setItem('tinyops_upgrade_intent', JSON.stringify({
        ...returnIntent,
        expiresAt: Date.now() + 30 * 60 * 1000,
      }));
    }

    const successUrl = returnIntent
      ? `/settings?tab=billing&status=success&returnTo=${encodeURIComponent(returnIntent.returnPath)}`
      : undefined;

    try {
      const { url } = await apiClient.createCheckoutSession(priceId, { successUrl });
      window.location.href = url;
    } catch (e) {
      showErrorToast(e);
      setLoading(null);
    }
  };

  const startTrial = async (returnIntent?: UpgradeIntent) => {
    const priceId = getPriceId('pro', 'monthly');
    if (!priceId) {
      showErrorToast(new Error('Billing is not configured. Contact support.'));
      return;
    }
    setLoading('trial');

    if (returnIntent) {
      localStorage.setItem('tinyops_upgrade_intent', JSON.stringify({
        ...returnIntent,
        expiresAt: Date.now() + 30 * 60 * 1000,
      }));
    }

    const successUrl = returnIntent
      ? `/settings?tab=billing&status=success&returnTo=${encodeURIComponent(returnIntent.returnPath)}`
      : undefined;

    try {
      const { url } = await apiClient.createCheckoutSession(priceId, { withTrial: true, successUrl });
      window.location.href = url;
    } catch (e) {
      showErrorToast(e);
      setLoading(null);
    }
  };

  return { upgrade, startTrial, loading };
}
