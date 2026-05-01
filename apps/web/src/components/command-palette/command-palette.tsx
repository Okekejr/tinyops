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
} from 'lucide-react';
import { useCommandPalette } from '@/hooks/use-command-palette';
import { useSidebar } from '@/contexts/sidebar-context';
import { toast } from 'sonner';

interface Command {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  group: 'Navigation' | 'Actions' | 'Quick Access';
  action: () => void;
}

export function CommandPalette() {
  const { isOpen, close } = useCommandPalette();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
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
    { id: 'quick-approvals', label: 'View pending approvals', icon: ClipboardCheck, group: 'Quick Access', action: () => router.push('/approvals?status=pending') },
    { id: 'quick-policies', label: 'View active policies', icon: Shield, group: 'Quick Access', action: () => router.push('/policies') },
    { id: 'quick-attention', label: 'View policies needing attention', icon: Shield, group: 'Quick Access', action: () => router.push('/policies?filter=attention') },
    { id: 'quick-coverage', label: 'View enforcement coverage map', icon: Shield, group: 'Quick Access', action: () => router.push('/policies?view=coverage') },
    { id: 'quick-deploy-status', label: 'Is it safe to deploy?', icon: Rocket, group: 'Quick Access', action: () => router.push('/dashboard/deploy-safety') },
    { id: 'quick-cost-status', label: 'Cost Guard status', icon: TrendingUp, group: 'Quick Access', action: () => router.push('/dashboard/cost-guard') },
    { id: 'quick-pr-score', label: 'PR health score', icon: ShieldCheck, group: 'Quick Access', action: () => router.push('/dashboard/pr-health') },
    { id: 'quick-export-report', label: 'Export protection report', icon: BarChart3, group: 'Quick Access', action: () => window.open('/dashboard/report', '_blank') },
  ];

  const filtered = query
    ? commands.filter((cmd) =>
        cmd.label.toLowerCase().includes(query.toLowerCase()),
      )
    : commands;

  const groups = ['Navigation', 'Actions', 'Quick Access'] as const;
  const groupedResults = groups
    .map((group) => ({
      group,
      items: filtered.filter((cmd) => cmd.group === group),
    }))
    .filter((g) => g.items.length > 0);

  const flatFiltered = groupedResults.flatMap((g) => g.items);

  const executeCommand = useCallback(
    (cmd: Command) => {
      close();
      setQuery('');
      cmd.action();
    },
    [close],
  );

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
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
        close();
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
  }, [isOpen, close, flatFiltered, selectedIndex, executeCommand]);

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
