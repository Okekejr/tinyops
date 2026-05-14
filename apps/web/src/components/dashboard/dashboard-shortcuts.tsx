'use client';

import { useState } from 'react';
import { CommandPalette } from '@/components/command-palette/command-palette';
import { ShortcutHelp } from '@/components/dashboard/shortcut-help';
import { useGlobalShortcuts } from '@/hooks/use-global-shortcuts';
import { toast } from 'sonner';

export function DashboardShortcuts() {
  const [helpOpen, setHelpOpen] = useState(false);

  const handleRefresh = () => {
    if (!navigator.onLine) {
      toast("You're offline — dashboard will refresh when you reconnect.");
    } else {
      window.dispatchEvent(new CustomEvent('dashboard-refresh'));
      toast('Dashboard refreshed');
    }
  };

  useGlobalShortcuts({
    onShowHelp: () => setHelpOpen(true),
    onRefreshDashboard: handleRefresh,
  });

  return (
    <>
      <CommandPalette />
      <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    </>
  );
}
