'use client';

import { useBillingStatus } from '@/contexts/billing-status-context';
import { PaymentFailureBanner } from './payment-failure-banner';
import { ActiveFreezeBanner } from '@/components/schedules/active-freeze-banner';

export function PaymentBannerSlot() {
  const { billingStatus } = useBillingStatus();
  const showPaymentBanner = billingStatus && billingStatus.paymentStatus !== 'active';

  if (showPaymentBanner) {
    return <PaymentFailureBanner />;
  }
  return <ActiveFreezeBanner />;
}
