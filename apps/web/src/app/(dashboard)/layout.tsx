import { Sidebar } from '@/components/dashboard/sidebar';
import { Header } from '@/components/dashboard/header';
import { PaymentBannerSlot } from '@/components/billing/payment-banner-slot';
import { DowngradeModal } from '@/components/billing/downgrade-modal';
import { ConnectionBanner } from '@/components/dashboard/connection-banner';
import { DashboardContent } from '@/components/dashboard/dashboard-content';
import { LoadingBar } from '@/components/dashboard/loading-bar';
import { SidebarProvider } from '@/contexts/sidebar-context';
import { CommandPaletteProvider } from '@/hooks/use-command-palette';
import { RulesDataProvider } from '@/hooks/use-rules-data';
import { DashboardShortcuts } from '@/components/dashboard/dashboard-shortcuts';
import { Providers } from './providers';
import { Toaster } from 'sonner';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Providers>
      <CommandPaletteProvider>
      <RulesDataProvider>
      <SidebarProvider>
        <div className="min-h-screen bg-surface-primary">
          <Sidebar />
          <DashboardContent>
            <Header />
            <LoadingBar />
            <ConnectionBanner />
            <PaymentBannerSlot />
            <DowngradeModal />
            <main className="px-8 py-8">{children}</main>
          </DashboardContent>
        </div>
        <DashboardShortcuts />
      </SidebarProvider>
      </RulesDataProvider>
      </CommandPaletteProvider>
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
