'use client';

import { Suspense } from 'react';
import { SessionProvider } from 'next-auth/react';
import { BillingStatusProvider } from '@/contexts/billing-status-context';
import { UpgradeProvider } from '@/contexts/upgrade-context';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <BillingStatusProvider>
        <Suspense fallback={null}>
          <UpgradeProvider>{children}</UpgradeProvider>
        </Suspense>
      </BillingStatusProvider>
    </SessionProvider>
  );
}
