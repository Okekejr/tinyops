'use client';

import { Menu, Search } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { TimeAwarenessIndicator } from '@/components/schedules/time-awareness-indicator';
import { NotificationCenter } from '@/components/notifications/notification-center';
import { GlobalRepoSwitcher } from '@/components/dashboard/global-repo-switcher';
import { useSidebar } from '@/contexts/sidebar-context';
import { useRepoContext } from '@/contexts/repo-context';
import { useCommandPalette } from '@/hooks/use-command-palette';

export function Header() {
  const { setMobileOpen } = useSidebar();
  const { open: openCommandPalette } = useCommandPalette();
  const { isRepoScoped } = useRepoContext();
  const prefersReducedMotion = useReducedMotion();

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-edge glass px-8 relative">
      <div className="flex items-center gap-3">
        <button
          className="lg:hidden p-2 -ml-2 text-content-secondary hover:text-content-primary transition-colors"
          onClick={() => setMobileOpen(true)}
          aria-label="Toggle navigation"
        >
          <Menu className="w-5 h-5" />
        </button>
        <GlobalRepoSwitcher />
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

      {/* Scope indicator strip */}
      <AnimatePresence>
        {isRepoScoped && (
          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            exit={{ scaleX: 0 }}
            transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.3, ease: 'easeOut' }}
            className="absolute bottom-0 left-0 right-0 h-0.5 bg-gradient-to-r from-transparent via-accent/40 to-transparent"
          />
        )}
      </AnimatePresence>
    </header>
  );
}
