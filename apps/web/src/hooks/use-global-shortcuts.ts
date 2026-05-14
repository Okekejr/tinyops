'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';

interface ShortcutHandlers {
  onShowHelp: () => void;
  onRefreshDashboard?: () => void;
}

export function useGlobalShortcuts({ onShowHelp, onRefreshDashboard }: ShortcutHandlers) {
  const router = useRouter();
  const pathname = usePathname();
  const [gPending, setGPending] = useState(false);
  const gTimeout = useRef<NodeJS.Timeout>();

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
        return;
      }

      if (e.key === '?' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        onShowHelp();
        return;
      }

      if (e.key === 'r' && !e.metaKey && !e.ctrlKey && pathname === '/dashboard') {
        e.preventDefault();
        onRefreshDashboard?.();
        return;
      }

      if (e.key === 'g' && !e.metaKey && !e.ctrlKey && !gPending) {
        setGPending(true);
        gTimeout.current = setTimeout(() => setGPending(false), 500);
        return;
      }

      if (gPending) {
        setGPending(false);
        if (gTimeout.current) clearTimeout(gTimeout.current);

        const routes: Record<string, string> = {
          h: '/dashboard',
          p: '/dashboard/pr-health',
          c: '/dashboard/cost-guard',
          d: '/dashboard/deploy-safety',
          r: '/rules',
          a: '/approvals',
          l: '/audit-log',
          s: '/settings',
          u: '/suggestions',
        };

        const route = routes[e.key];
        if (route) {
          e.preventDefault();
          router.push(route);
        }
      }
    };

    window.addEventListener('keydown', handler);
    return () => {
      window.removeEventListener('keydown', handler);
      if (gTimeout.current) clearTimeout(gTimeout.current);
    };
  }, [gPending, router, pathname, onShowHelp, onRefreshDashboard]);
}
