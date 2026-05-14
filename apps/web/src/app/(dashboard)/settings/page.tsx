'use client';

import { useState, useCallback, useEffect, useRef, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { motion } from 'framer-motion';
import {
  User,
  Building2,
  CreditCard,
  Key,
  AlertTriangle,
  Bell,
  Shield,
} from 'lucide-react';
import { PageTransition } from '@/components/ui/motion';
import { cn } from '@/lib/utils';
import { useTabSync } from '@/hooks/use-tab-sync';
import { ProfileTab } from '@/components/settings/profile-tab';
import { OrganizationTab } from '@/components/settings/organization-tab';
import { BillingTab } from '@/components/settings/billing-tab';
import { NotificationsTab } from '@/components/settings/notifications-tab';
import { ApiTab } from '@/components/settings/api-tab';
import { DangerTab } from '@/components/settings/danger-tab';
import { SecurityTab } from '@/components/settings/security-tab';

const tabs = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'organization', label: 'Organization', icon: Building2 },
  { id: 'billing', label: 'Billing', icon: CreditCard },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'security', label: 'Security', icon: Shield },
  { id: 'api', label: 'API', icon: Key },
  { id: 'danger', label: 'Danger Zone', icon: AlertTriangle },
] as const;

type TabId = (typeof tabs)[number]['id'];

const TAB_IDS = tabs.map((t) => t.id) as unknown as readonly TabId[];

const TAB_REDIRECTS: Record<string, string> = {
  team: '/team',
};

function SettingsContent() {
  const searchParams = useSearchParams();
  const exportParam = searchParams.get('export');

  const [activeTab, setActiveTab] = useTabSync<TabId>('profile', TAB_IDS, TAB_REDIRECTS);
  const [dirtyTabs, setDirtyTabs] = useState<Set<string>>(new Set());
  const [showDirtyWarning, setShowDirtyWarning] = useState<TabId | null>(null);
  const mobileTabsRef = useRef<HTMLDivElement>(null);

  // Auto-switch to danger tab when export param is present
  useEffect(() => {
    if (exportParam) {
      setActiveTab('danger');
    }
  }, [exportParam, setActiveTab]);

  const handleDirtyChange = useCallback((tabId: string, dirty: boolean) => {
    setDirtyTabs((prev) => {
      const next = new Set(prev);
      if (dirty) next.add(tabId);
      else next.delete(tabId);
      return next;
    });
  }, []);

  const handleTabSwitch = useCallback((tabId: TabId) => {
    if (dirtyTabs.has(activeTab)) {
      setShowDirtyWarning(tabId);
      return;
    }
    setActiveTab(tabId);
  }, [activeTab, dirtyTabs, setActiveTab]);

  const confirmSwitch = useCallback(() => {
    if (showDirtyWarning) {
      setDirtyTabs((prev) => {
        const next = new Set(prev);
        next.delete(activeTab);
        return next;
      });
      setActiveTab(showDirtyWarning);
      setShowDirtyWarning(null);
    }
  }, [activeTab, showDirtyWarning, setActiveTab]);

  useEffect(() => {
    if (dirtyTabs.size === 0) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirtyTabs.size]);

  useEffect(() => {
    const container = mobileTabsRef.current;
    if (!container) return;
    const activeEl = container.querySelector('[data-active="true"]');
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [activeTab]);

  return (
    <PageTransition>
      <div className="mb-6 md:mb-8 flex items-start justify-between">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Settings</h2>
          <p className="text-sm text-content-tertiary mt-1">Manage your account, team, and billing</p>
        </div>
        <span className="hidden sm:flex items-center gap-1.5 text-2xs text-content-tertiary mt-1">
          <kbd className="inline-flex h-5 min-w-[20px] items-center justify-center rounded border border-edge/40 px-1 text-[10px] font-mono">⌘K</kbd>
          to search settings
        </span>
      </div>

      {/* Mobile: horizontal scrollable tab bar */}
      <div
        ref={mobileTabsRef}
        className="md:hidden flex gap-1 overflow-x-auto pb-4 mb-4 -mx-4 px-4 scrollbar-none snap-x snap-mandatory"
        role="tablist"
        aria-label="Settings tabs"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            aria-selected={activeTab === tab.id}
            data-active={activeTab === tab.id}
            onClick={() => handleTabSwitch(tab.id)}
            className={cn(
              'flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs whitespace-nowrap shrink-0 snap-start transition-colors',
              activeTab === tab.id
                ? 'bg-surface-secondary text-content-primary'
                : 'text-content-tertiary hover:text-content-secondary',
              tab.id === 'danger' && 'text-danger/70',
            )}
          >
            <tab.icon className={cn('h-3.5 w-3.5', activeTab === tab.id && tab.id !== 'danger' && 'text-accent')} />
            {tab.label}
          </button>
        ))}
      </div>

      <div className="flex gap-8">
        {/* Desktop: vertical sidebar tabs */}
        <nav className="hidden md:block w-48 shrink-0 space-y-0.5" role="tablist" aria-label="Settings tabs">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => handleTabSwitch(tab.id)}
              className={cn(
                'relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors duration-150',
                activeTab === tab.id
                  ? 'text-content-primary bg-surface-secondary'
                  : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary/50',
                tab.id === 'danger' && 'text-danger/70 hover:text-danger',
              )}
            >
              {activeTab === tab.id && (
                <motion.div
                  layoutId="settings-tab"
                  className="absolute inset-0 rounded-lg bg-surface-secondary"
                  transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
                />
              )}
              <tab.icon className={cn('relative z-10 h-4 w-4 transition-transform', activeTab === tab.id && tab.id !== 'danger' && 'text-accent scale-105')} />
              <span className="relative z-10">{tab.label}</span>
            </button>
          ))}
        </nav>

        <div className="flex-1 min-w-0" role="tabpanel">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            {activeTab === 'profile' && <ProfileTab onDirtyChange={(d) => handleDirtyChange('profile', d)} />}
            {activeTab === 'organization' && <OrganizationTab onDirtyChange={(d) => handleDirtyChange('organization', d)} />}
            {activeTab === 'billing' && <BillingTab />}
            {activeTab === 'notifications' && <NotificationsTab />}
            {activeTab === 'security' && <SecurityTab />}
            {activeTab === 'api' && <ApiTab />}
            {activeTab === 'danger' && <DangerTab initialExportId={exportParam} />}
          </motion.div>
        </div>
      </div>

      {showDirtyWarning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Unsaved changes warning">
          <div className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-6 space-y-4">
            <h3 className="text-sm font-semibold text-content-primary">You have unsaved changes</h3>
            <p className="text-xs text-content-tertiary">Switching tabs will discard your changes.</p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowDirtyWarning(null)}
                className="px-3 py-1.5 rounded-lg text-sm text-content-secondary hover:bg-surface-tertiary transition-colors"
                autoFocus
              >
                Stay
              </button>
              <button
                onClick={confirmSwitch}
                className="px-3 py-1.5 rounded-lg text-sm bg-danger/10 text-danger hover:bg-danger/20 transition-colors"
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      )}
    </PageTransition>
  );
}

export default function SettingsPage() {
  return (
    <Suspense>
      <SettingsContent />
    </Suspense>
  );
}
