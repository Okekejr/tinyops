'use client';

import { cn } from '@/lib/utils';
import { useSidebar } from '@/contexts/sidebar-context';
import type { ReactNode } from 'react';

export function DashboardContent({ children }: { children: ReactNode }) {
  const { collapsed } = useSidebar();

  return (
    <div
      className={cn(
        'transition-[padding-left] duration-200 will-change-[padding-left]',
        collapsed ? 'lg:pl-12' : 'lg:pl-[240px]',
        'max-lg:pl-0',
      )}
    >
      {children}
    </div>
  );
}
