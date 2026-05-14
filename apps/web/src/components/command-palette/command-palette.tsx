'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  LayoutDashboard,
  ShieldCheck,
  TrendingUp,
  Rocket,
  Shield,
  Zap,
  CalendarClock,
  ClipboardCheck,
  History,
  BarChart3,
  Plug,
  Settings,
  Plus,
  RefreshCw,
  PanelLeftClose,
  Search,
  Snowflake,
  Activity,
  ScrollText,
  User,
  Building2,
  CreditCard,
  Bell,
  Key,
  Users,
  AlertTriangle,
  FolderGit2,
  HeartPulse,
} from 'lucide-react';
import { useCommandPalette } from '@/hooks/use-command-palette';
import { useSidebar } from '@/contexts/sidebar-context';
import { useRepoContext } from '@/contexts/repo-context';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { toast } from 'sonner';

interface Command {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  group: 'Navigation' | 'Repository' | 'Actions' | 'Quick Access' | 'Settings';
  action: () => void;
}

export function CommandPalette() {
  const { isOpen, close } = useCommandPalette();
  const { activeRepo, setRepo, repos, recentRepos } = useRepoContext();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [confirmAction, setConfirmAction] = useState<{ label: string; onConfirm: () => void } | null>(null);
  const [actionInFlight, setActionInFlight] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const { toggle: toggleSidebar } = useSidebar();

  const commands: Command[] = [
    { id: 'nav-dashboard', label: 'Go to Dashboard', icon: LayoutDashboard, group: 'Navigation', action: () => router.push('/dashboard') },
    { id: 'nav-pr-health', label: 'Go to PR Health', icon: ShieldCheck, group: 'Navigation', action: () => router.push('/dashboard/pr-health') },
    { id: 'nav-cost-guard', label: 'Go to Cost Guard', icon: TrendingUp, group: 'Navigation', action: () => router.push('/dashboard/cost-guard') },
    { id: 'nav-deploy-safety', label: 'Go to Deploy Safety', icon: Rocket, group: 'Navigation', action: () => router.push('/dashboard/deploy-safety') },
    { id: 'nav-policies', label: 'Go to Policies', icon: Shield, group: 'Navigation', action: () => router.push('/policies') },
    { id: 'nav-rules', label: 'Go to Rules', icon: Zap, group: 'Navigation', action: () => router.push('/rules') },
    { id: 'nav-schedules', label: 'Go to Schedules', icon: CalendarClock, group: 'Navigation', action: () => router.push('/schedules') },
    { id: 'nav-approvals', label: 'Go to Approvals', icon: ClipboardCheck, group: 'Navigation', action: () => router.push('/approvals') },
    { id: 'nav-audit-log', label: 'Go to Audit Log', icon: History, group: 'Navigation', action: () => router.push('/audit-log') },
    { id: 'nav-analytics', label: 'Go to Analytics', icon: BarChart3, group: 'Navigation', action: () => router.push('/dashboard/analytics') },
    { id: 'nav-integrations', label: 'Go to Integrations', icon: Plug, group: 'Navigation', action: () => router.push('/integrations') },
    { id: 'nav-settings', label: 'Go to Settings', icon: Settings, group: 'Navigation', action: () => router.push('/settings') },
    {
      id: 'action-create-rule',
      label: 'Create new rule',
      icon: Plus,
      group: 'Actions',
      action: () => router.push('/rules?action=create'),
    },
    {
      id: 'action-refresh',
      label: 'Refresh dashboard',
      icon: RefreshCw,
      group: 'Actions',
      action: () => {
        if (!navigator.onLine) {
          toast("You're offline — dashboard will refresh when you reconnect.");
        } else {
          window.dispatchEvent(new CustomEvent('dashboard-refresh'));
          toast('Dashboard refreshed');
        }
      },
    },
    {
      id: 'action-toggle-sidebar',
      label: 'Toggle sidebar',
      icon: PanelLeftClose,
      group: 'Actions',
      action: () => toggleSidebar(),
    },
    { id: 'action-create-policy', label: 'Create new policy', icon: Plus, group: 'Actions', action: () => router.push('/policies/new') },
    { id: 'action-browse-templates', label: 'Browse policy templates', icon: Shield, group: 'Actions', action: () => router.push('/policies/templates') },
    {
      id: 'action-freeze-1h',
      label: 'Quick freeze (1 hour)',
      icon: Snowflake,
      group: 'Actions',
      action: () => {
        setConfirmAction({
          label: 'Freeze all time-constrained rules for 1 hour?',
          onConfirm: () => {
            setActionInFlight(true);
            close();
            apiClient.quickFreeze(60)
              .then(async () => {
                toast.success('Freeze activated for 1 hour', {
                  duration: 8000,
                  action: {
                    label: 'Undo',
                    onClick: async () => {
                      try {
                        const windows = await apiClient.getFreezeWindows();
                        const latest = windows.find((w) => w.computedStatus === 'active');
                        if (latest) await apiClient.endFreezeWindowEarly(latest.id);
                        toast.success('Freeze ended');
                      } catch { /* best effort */ }
                    },
                  },
                });
              })
              .catch((e) => showErrorToast(e))
              .finally(() => setActionInFlight(false));
          },
        });
      },
    },
    {
      id: 'action-freeze-4h',
      label: 'Quick freeze (4 hours)',
      icon: Snowflake,
      group: 'Actions',
      action: () => {
        setConfirmAction({
          label: 'Freeze all time-constrained rules for 4 hours?',
          onConfirm: () => {
            setActionInFlight(true);
            close();
            apiClient.quickFreeze(240)
              .then(async () => {
                toast.success('Freeze activated for 4 hours', {
                  duration: 8000,
                  action: {
                    label: 'Undo',
                    onClick: async () => {
                      try {
                        const windows = await apiClient.getFreezeWindows();
                        const latest = windows.find((w) => w.computedStatus === 'active');
                        if (latest) await apiClient.endFreezeWindowEarly(latest.id);
                        toast.success('Freeze ended');
                      } catch { /* best effort */ }
                    },
                  },
                });
              })
              .catch((e) => showErrorToast(e))
              .finally(() => setActionInFlight(false));
          },
        });
      },
    },
    {
      id: 'action-new-freeze-window',
      label: 'New freeze window',
      icon: CalendarClock,
      group: 'Actions',
      action: () => router.push('/schedules?newWindow=true'),
    },
    { id: 'quick-approvals', label: 'View pending approvals', icon: ClipboardCheck, group: 'Quick Access', action: () => router.push('/approvals') },
    { id: 'quick-failures', label: 'View recent failures', icon: Activity, group: 'Quick Access', action: () => router.push('/logs?status=failure') },
    { id: 'quick-activity', label: 'View all activity', icon: ScrollText, group: 'Quick Access', action: () => router.push('/logs') },
    { id: 'quick-policies', label: 'View active policies', icon: Shield, group: 'Quick Access', action: () => router.push('/policies') },
    { id: 'quick-attention', label: 'View policies needing attention', icon: Shield, group: 'Quick Access', action: () => router.push('/policies?filter=attention') },
    { id: 'quick-coverage', label: 'View enforcement coverage map', icon: Shield, group: 'Quick Access', action: () => router.push('/policies?view=coverage') },
    { id: 'quick-deploy-status', label: 'Is it safe to deploy?', icon: Rocket, group: 'Quick Access', action: () => router.push('/dashboard/deploy-safety') },
    { id: 'quick-cost-status', label: 'Cost Guard status', icon: TrendingUp, group: 'Quick Access', action: () => router.push('/dashboard/cost-guard') },
    { id: 'quick-pr-score', label: 'PR health score', icon: ShieldCheck, group: 'Quick Access', action: () => router.push('/dashboard/pr-health') },
    { id: 'quick-billing-health', label: 'View billing health', icon: HeartPulse, group: 'Quick Access', action: () => router.push('/settings?tab=billing#billing-activity') },
    { id: 'quick-export-report', label: 'Export protection report', icon: BarChart3, group: 'Quick Access', action: () => window.open('/dashboard/report', '_blank') },
    { id: 'settings-profile', label: 'Settings: Profile', icon: User, group: 'Settings', action: () => router.push('/settings') },
    { id: 'settings-organization', label: 'Settings: Organization', icon: Building2, group: 'Settings', action: () => router.push('/settings?tab=organization') },
    { id: 'settings-billing', label: 'Settings: Billing & Plans', icon: CreditCard, group: 'Settings', action: () => router.push('/settings?tab=billing') },
    { id: 'settings-notifications', label: 'Settings: Notifications', icon: Bell, group: 'Settings', action: () => router.push('/settings?tab=notifications') },
    { id: 'settings-api', label: 'Settings: API Keys & Webhooks', icon: Key, group: 'Settings', action: () => router.push('/settings?tab=api') },
    { id: 'settings-danger', label: 'Settings: Danger Zone', icon: AlertTriangle, group: 'Settings', action: () => router.push('/settings?tab=danger') },
    { id: 'settings-team', label: 'Manage Team', icon: Users, group: 'Settings', action: () => router.push('/team') },
    { id: 'settings-integrations', label: 'Manage Integrations', icon: Plug, group: 'Settings', action: () => router.push('/integrations') },
    { id: 'settings-invite', label: 'Invite Team Member', icon: Plus, group: 'Settings', action: () => router.push('/team') },
    { id: 'settings-generate-key', label: 'Generate API Key', icon: Key, group: 'Settings', action: () => router.push('/settings?tab=api') },
  ];

  const isRepoQuery = query.includes('/') || query.toLowerCase().startsWith('switch');
  const displayRepos = isRepoQuery ? repos : recentRepos.slice(0, 5);

  const repoCommands: Command[] = [
    {
      id: 'repo-all',
      label: activeRepo ? 'Switch to: All repositories' : 'All repositories (active)',
      icon: FolderGit2,
      group: 'Repository',
      action: () => { setRepo(null); close(); },
    },
    ...displayRepos.map((repo) => ({
      id: `repo-${repo.fullName}`,
      label: repo.fullName === activeRepo
        ? `${repo.fullName} (active)`
        : `Switch to: ${repo.fullName}`,
      icon: FolderGit2,
      group: 'Repository' as const,
      action: () => { setRepo(repo.fullName); close(); },
    })),
  ];

  const allCommands = [...commands, ...repoCommands];

  const filtered = query
    ? allCommands.filter((cmd) =>
        cmd.label.toLowerCase().includes(query.toLowerCase()),
      )
    : allCommands;

  const groups = ['Navigation', 'Repository', 'Actions', 'Quick Access', 'Settings'] as const;
  const groupedResults = groups
    .map((group) => ({
      group,
      items: filtered.filter((cmd) => cmd.group === group),
    }))
    .filter((g) => g.items.length > 0);

  const flatFiltered = groupedResults.flatMap((g) => g.items);

  const executeCommand = useCallback(
    (cmd: Command) => {
      if (actionInFlight) return;
      setQuery('');
      cmd.action();
      if (!confirmAction) {
        close();
      }
    },
    [close, actionInFlight, confirmAction],
  );

  const handleConfirm = useCallback(() => {
    if (!confirmAction || actionInFlight) return;
    confirmAction.onConfirm();
    setConfirmAction(null);
  }, [confirmAction, actionInFlight]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setConfirmAction(null);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;

    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmAction) {
          setConfirmAction(null);
        } else {
          close();
        }
        return;
      }
      if (confirmAction) {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleConfirm();
        }
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(i + 1, flatFiltered.length - 1));
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
      }
      if (e.key === 'Enter' && flatFiltered[selectedIndex]) {
        e.preventDefault();
        executeCommand(flatFiltered[selectedIndex]);
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, close, flatFiltered, selectedIndex, executeCommand, confirmAction, handleConfirm]);

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[var(--z-dialog-backdrop)] bg-black/50"
            onClick={close}
          />
          <div className="fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center pt-[20vh]">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 400, damping: 30 }}
              className="w-full max-w-[640px] rounded-2xl border border-edge/40 glass overflow-hidden shadow-2xl"
            >
              <div className="flex items-center gap-3 px-4 py-3 border-b border-edge/30">
                <Search className="h-4 w-4 text-content-tertiary shrink-0" />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Type a command or search..."
                  className="flex-1 bg-transparent text-sm font-mono text-content-primary placeholder:text-content-tertiary outline-none"
                />
              </div>

              <div className="max-h-[320px] overflow-y-auto py-2">
                {confirmAction ? (
                  <div className="px-4 py-6 text-center">
                    <Snowflake className="h-8 w-8 text-warning mx-auto mb-3" />
                    <p className="text-sm text-content-primary font-medium mb-1">{confirmAction.label}</p>
                    <p className="text-xs text-content-tertiary mb-4">Press Enter to confirm or Esc to cancel</p>
                    <div className="flex items-center justify-center gap-2">
                      <button
                        onClick={() => setConfirmAction(null)}
                        className="px-3 py-1.5 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleConfirm}
                        disabled={actionInFlight}
                        className="px-3 py-1.5 text-xs bg-warning/10 text-warning rounded-lg hover:bg-warning/20 transition-colors"
                      >
                        {actionInFlight ? 'Activating...' : 'Confirm'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {groupedResults.length === 0 && (
                      <p className="text-sm text-content-tertiary text-center py-8">
                        No results found
                      </p>
                    )}
                    {groupedResults.map(({ group, items }) => (
                      <div key={group}>
                        <p className="px-4 py-1.5 text-[11px] font-medium text-content-tertiary uppercase tracking-wider">
                          {group}
                        </p>
                        {items.map((cmd) => {
                          const globalIndex = flatFiltered.indexOf(cmd);
                          const isSelected = globalIndex === selectedIndex;
                          return (
                            <button
                              key={cmd.id}
                              onClick={() => executeCommand(cmd)}
                              onMouseEnter={() => setSelectedIndex(globalIndex)}
                              className={`flex w-full items-center gap-3 px-4 py-2 text-sm transition-colors ${
                                isSelected
                                  ? 'bg-surface-secondary text-content-primary'
                                  : 'text-content-secondary hover:bg-surface-secondary/50'
                              }`}
                            >
                              <cmd.icon className="h-4 w-4 shrink-0" />
                              <span>{cmd.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </>
                )}
              </div>

              <div className="flex items-center justify-end gap-4 px-4 py-2 border-t border-edge/30 text-2xs text-content-tertiary">
                <span>↑↓ Navigate</span>
                <span>↵ Select</span>
                <span>Esc Close</span>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
