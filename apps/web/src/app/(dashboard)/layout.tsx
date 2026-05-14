import { Sidebar } from '@/components/dashboard/sidebar';
import { Header } from '@/components/dashboard/header';
import { PaymentBannerSlot } from '@/components/billing/payment-banner-slot';
import { DowngradeModal } from '@/components/billing/downgrade-modal';
import { DunningFinalWarningModal } from '@/components/billing/dunning-final-warning-modal';
import { ConnectionBanner } from '@/components/dashboard/connection-banner';
import { DeletionBanner } from '@/components/layout/deletion-banner';
import { DashboardContent } from '@/components/dashboard/dashboard-content';
import { LoadingBar } from '@/components/dashboard/loading-bar';
import { HeartbeatBar } from '@/components/ui/heartbeat-bar';
import { SidebarProvider } from '@/contexts/sidebar-context';
import { RepoProvider } from '@/contexts/repo-context';
import { CommandPaletteProvider } from '@/hooks/use-command-palette';
import { RulesDataProvider } from '@/hooks/use-rules-data';
import { DashboardShortcuts } from '@/components/dashboard/dashboard-shortcuts';
import { RepoTransitionOverlay } from '@/components/dashboard/repo-transition-overlay';
import { ConnectionStatusProvider } from '@/components/providers/connection-status-provider';
import { SystemHealthProvider } from '@/contexts/system-health-context';
import { OperationsHealthProvider } from '@/contexts/operations-health-context';
import { ConnectionWiring } from '@/components/providers/connection-wiring';
import { DegradationBanner } from '@/components/dashboard/degradation-banner';
import { SystemEventToasts } from '@/components/providers/system-event-toasts';
import { BackgroundTasksProvider } from '@/contexts/background-tasks-context';
import { BackgroundTaskTraySlot } from '@/components/dashboard/background-task-tray-slot';
import { Providers } from './providers';
import { Toaster } from 'sonner';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Providers>
      <ConnectionStatusProvider>
      <CommandPaletteProvider>
      <RepoProvider>
      <RulesDataProvider>
      <SystemHealthProvider>
      <OperationsHealthProvider>
      <SidebarProvider>
      <BackgroundTasksProvider>
        <div className="min-h-screen bg-surface-primary">
          <Sidebar />
          <DashboardContent>
            <Header />
            <LoadingBar />
            <HeartbeatBar />
            <ConnectionBanner />
            <DegradationBanner />
            <DeletionBanner />
            <PaymentBannerSlot />
            <DowngradeModal />
            <DunningFinalWarningModal />
            <main className="px-8 py-8 relative">
              <RepoTransitionOverlay />
              {children}
            </main>
          </DashboardContent>
        </div>
        <BackgroundTaskTraySlot />
        <DashboardShortcuts />
        <SystemEventToasts />
      </BackgroundTasksProvider>
      </SidebarProvider>
      </OperationsHealthProvider>
      </SystemHealthProvider>
      </RulesDataProvider>
      </RepoProvider>
      </CommandPaletteProvider>
      <ConnectionWiring />
      </ConnectionStatusProvider>
      <Toaster
        theme="dark"
        position="bottom-right"
        duration={4000}
        visibleToasts={3}
        closeButton
        toastOptions={{
          style: {
            background: 'rgb(var(--bg-elevated))',
            border: '1px solid rgb(var(--border-subtle))',
            color: 'rgb(var(--text-primary))',
          },
          classNames: {
            error: 'border-danger/20 shadow-[0_0_12px_rgb(var(--danger)/0.06)]',
            success: 'border-success/20',
            warning: 'border-warning/20',
          },
        }}
      />
    </Providers>
  );
}
