'use client';

import { OptionalBillingProvider } from '@/contexts/billing-status-context';

export function PricingProviders({ children }: { children: React.ReactNode }) {
  return <OptionalBillingProvider>{children}</OptionalBillingProvider>;
}
