'use client';

import { useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { getPriceId, type BillingPeriod } from '@/lib/price-ids';
import type { PlanType } from '@tinyops/shared';

export function useUpgrade() {
  const [loading, setLoading] = useState<string | null>(null);

  const upgrade = async (plan: Exclude<PlanType, 'free'>, period: BillingPeriod = 'monthly') => {
    const priceId = getPriceId(plan, period);
    if (!priceId) {
      showErrorToast(new Error('Billing is not configured. Contact support.'));
      return;
    }
    setLoading(plan);
    try {
      const { url } = await apiClient.createCheckoutSession(priceId);
      window.location.href = url;
    } catch (e) {
      showErrorToast(e);
      setLoading(null);
    }
  };

  return { upgrade, loading };
}
