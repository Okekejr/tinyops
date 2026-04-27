'use client';

import { usePathname } from 'next/navigation';
import { TimeAwarenessIndicator } from '@/components/schedules/time-awareness-indicator';

const titles: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/dashboard/pr-health': 'PR Health',
  '/dashboard/pr-health/settings': 'PR Health Settings',
  '/rules': 'Rules',
  '/rules/new': 'New Rule',
  '/logs': 'Execution Logs',
  '/integrations': 'Integrations',
  '/settings': 'Settings',
  '/schedules': 'Schedules',
};

function getTitle(pathname: string): string {
  if (titles[pathname]) return titles[pathname];
  if (pathname.startsWith('/dashboard/pr-health')) return 'PR Health';
  if (pathname.startsWith('/rules/') && pathname !== '/rules/new') return 'Edit Rule';
  return 'Dashboard';
}

export function Header() {
  const pathname = usePathname();
  const title = getTitle(pathname);

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-edge glass px-8">
      <h1 className="text-sm font-medium text-content-primary">{title}</h1>
      <TimeAwarenessIndicator />
    </header>
  );
}
