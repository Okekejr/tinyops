'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import {
  Zap,
  ScrollText,
  Plug,
  Settings,
  ChevronRight,
} from 'lucide-react';
import { motion } from 'framer-motion';

const navItems = [
  { label: 'Rules', href: '/rules', icon: Zap },
  { label: 'Logs', href: '/logs', icon: ScrollText },
  { label: 'Integrations', href: '/integrations', icon: Plug },
  { label: 'Settings', href: '/settings', icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="fixed inset-y-0 left-0 z-30 flex w-[240px] flex-col border-r border-edge bg-surface-primary">
      <div className="flex h-14 items-center gap-2.5 px-5 border-b border-edge">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
          <Zap className="h-3.5 w-3.5 text-surface-primary" />
        </div>
        <span className="text-sm font-semibold tracking-tight">TinyOps</span>
        <span className="ml-auto rounded-full bg-surface-tertiary px-1.5 py-0.5 text-2xs text-content-tertiary font-medium">
          BETA
        </span>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-0.5">
        {navItems.map((item) => {
          const isActive = pathname === item.href || pathname.startsWith(item.href + '/');
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-150',
                isActive
                  ? 'text-content-primary'
                  : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary',
              )}
            >
              {isActive && (
                <motion.div
                  layoutId="sidebar-active"
                  className="absolute inset-0 rounded-lg bg-surface-secondary"
                  transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
                />
              )}
              <item.icon className={cn('relative z-10 h-4 w-4', isActive && 'text-accent')} />
              <span className="relative z-10">{item.label}</span>
              {isActive && (
                <ChevronRight className="relative z-10 ml-auto h-3.5 w-3.5 text-content-tertiary" />
              )}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-edge px-3 py-3">
        <div className="flex items-center gap-3 rounded-lg px-3 py-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-accent/20 text-accent text-xs font-semibold">
            E
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-content-primary truncate">Emmanuel</p>
            <p className="text-2xs text-content-tertiary truncate">Free plan</p>
          </div>
        </div>
      </div>
    </aside>
  );
}
