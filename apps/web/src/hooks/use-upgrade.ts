'use client';

import { useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { getPriceId, type BillingPeriod } from '@/lib/price-ids';
import { safeLocalStorage, safeSessionStorage } from '@/lib/safe-storage';
import type { PlanType } from '@tinyops/shared';

export interface UpgradeIntent {
  action: 'create-rule' | 'connect-repo' | 'add-integration' | 'add-member';
  returnPath: string;
  context?: Record<string, string>;
}

function writeUpgradeIntent(intent: UpgradeIntent) {
  const payload = JSON.stringify({
    ...intent,
    expiresAt: Date.now() + 2 * 60 * 60 * 1000,
  });
  safeLocalStorage.setItem('tinyops_upgrade_intent', payload);
  safeSessionStorage.setItem('tinyops_upgrade_intent', payload);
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
      writeUpgradeIntent(returnIntent);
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
      writeUpgradeIntent(returnIntent);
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
