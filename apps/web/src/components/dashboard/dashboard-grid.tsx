'use client';

import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

interface DashboardGridProps {
  children: ReactNode;
  className?: string;
}

export function DashboardGrid({ children, className }: DashboardGridProps) {
  return (
    <div
      className={cn(
        'grid grid-cols-1 md:grid-cols-8 xl:grid-cols-12',
        'gap-[var(--space-dashboard-gap)]',
        className,
      )}
    >
      {children}
    </div>
  );
}
