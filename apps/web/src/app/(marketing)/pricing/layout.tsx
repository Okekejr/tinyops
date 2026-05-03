'use client';

import { OptionalBillingProvider } from '@/contexts/billing-status-context';

export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return <OptionalBillingProvider>{children}</OptionalBillingProvider>;
}
