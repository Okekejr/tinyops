'use client';

import { SessionProvider } from 'next-auth/react';
import { BillingStatusProvider } from '@/contexts/billing-status-context';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <BillingStatusProvider>{children}</BillingStatusProvider>
    </SessionProvider>
  );
}
