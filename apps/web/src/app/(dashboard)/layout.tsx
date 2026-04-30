import { Sidebar } from '@/components/dashboard/sidebar';
import { Header } from '@/components/dashboard/header';
import { PaymentBannerSlot } from '@/components/billing/payment-banner-slot';
import { DowngradeModal } from '@/components/billing/downgrade-modal';
import { ConnectionBanner } from '@/components/dashboard/connection-banner';
import { Providers } from './providers';
import { Toaster } from 'sonner';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Providers>
      <div className="min-h-screen bg-surface-primary">
        <Sidebar />
        <div className="pl-[240px]">
          <Header />
          <ConnectionBanner />
          <PaymentBannerSlot />
          <DowngradeModal />
          <main className="px-8 py-8">{children}</main>
        </div>
      </div>
      <Toaster
        theme="dark"
        position="bottom-right"
        duration={3000}
        toastOptions={{
          style: {
            background: 'rgb(var(--bg-elevated))',
            border: '1px solid rgb(var(--border-subtle))',
            color: 'rgb(var(--text-primary))',
          },
        }}
      />
    </Providers>
  );
}
