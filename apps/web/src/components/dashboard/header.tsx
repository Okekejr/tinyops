'use client';

import { usePathname } from 'next/navigation';
import { Menu, Search } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { TimeAwarenessIndicator } from '@/components/schedules/time-awareness-indicator';
import { NotificationCenter } from '@/components/notifications/notification-center';
import { useSidebar } from '@/contexts/sidebar-context';
import { useCommandPalette } from '@/hooks/use-command-palette';

const titles: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/dashboard/pr-health': 'PR Health',
  '/dashboard/pr-health/settings': 'PR Health Settings',
  '/dashboard/cost-guard': 'Cost Guard',
  '/dashboard/deploy-safety': 'Deploy Safety',
  '/dashboard/analytics': 'Analytics',
  '/rules': 'Rules',
  '/rules/new': 'New Rule',
  '/logs': 'Execution Logs',
  '/integrations': 'Integrations',
  '/settings': 'Settings',
  '/notifications': 'Notifications',
  '/schedules': 'Schedules',
  '/approvals': 'Approvals',
  '/audit-log': 'Audit Log',
  '/policies': 'Policies',
};

function getTitle(pathname: string): string {
  if (titles[pathname]) return titles[pathname];
  if (pathname.startsWith('/dashboard/pr-health')) return 'PR Health';
  if (pathname.startsWith('/dashboard/cost-guard')) return 'Cost Guard';
  if (pathname.startsWith('/dashboard/deploy-safety')) return 'Deploy Safety';
  if (pathname.startsWith('/rules/') && pathname !== '/rules/new') return 'Edit Rule';
  return 'Dashboard';
}

export function Header() {
  const pathname = usePathname();
  const title = getTitle(pathname);
  const { setMobileOpen } = useSidebar();
  const { open: openCommandPalette } = useCommandPalette();

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-edge glass px-8">
      <div className="flex items-center gap-3">
        <button
          className="lg:hidden p-2 -ml-2 text-content-secondary hover:text-content-primary transition-colors"
          onClick={() => setMobileOpen(true)}
          aria-label="Toggle navigation"
        >
          <Menu className="w-5 h-5" />
        </button>
        <AnimatePresence mode="wait">
          <motion.h1
            key={title}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.15 }}
            className="text-sm font-medium text-content-primary"
          >
            {title}
          </motion.h1>
        </AnimatePresence>
      </div>
      <div className="flex items-center gap-3">
        <button
          onClick={openCommandPalette}
          className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-secondary border border-edge/30 text-content-tertiary hover:text-content-secondary transition-colors"
        >
          <Search className="w-3.5 h-3.5" />
          <span className="text-xs">Search</span>
          <div className="flex gap-0.5">
            <kbd className="inline-flex h-4 min-w-[16px] items-center justify-center rounded border border-edge bg-surface-tertiary px-1 text-2xs font-mono">⌘</kbd>
            <kbd className="inline-flex h-4 min-w-[16px] items-center justify-center rounded border border-edge bg-surface-tertiary px-1 text-2xs font-mono">K</kbd>
          </div>
        </button>
        <NotificationCenter />
        <TimeAwarenessIndicator />
      </div>
    </header>
  );
}
