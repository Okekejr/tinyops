'use client';

import { useState, useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import {
  LayoutDashboard,
  ShieldCheck,
  TrendingUp,
  Rocket,
  Zap,
  ScrollText,
  BarChart3,
  Plug,
  Settings,
  CalendarClock,
  ChevronRight,
  LogOut,
  Shield,
  History,
  ClipboardCheck,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { useSession, signOut } from 'next-auth/react';
import Image from 'next/image';
import { StaleDot } from '@/components/ui/stale-dot';

interface NavItem {
  label: string;
  href: string;
  icon: typeof LayoutDashboard;
  exactMatch?: boolean;
  suffix?: string;
}

interface NavSection {
  title?: string;
  items: NavItem[];
}

const sections: NavSection[] = [
  {
    items: [
      { label: 'Home', href: '/dashboard', icon: LayoutDashboard, exactMatch: true },
    ],
  },
  {
    title: 'Protection',
    items: [
      { label: 'PR Health', href: '/dashboard/pr-health', icon: ShieldCheck },
      { label: 'Cost Guard', href: '/dashboard/cost-guard', icon: TrendingUp },
      { label: 'Deploy Safety', href: '/dashboard/deploy-safety', icon: Rocket },
    ],
  },
  {
    title: 'Enforcement',
    items: [
      { label: 'Policies', href: '/policies', icon: Shield },
    ],
  },
  {
    title: 'Tools',
    items: [
      { label: 'All Rules', href: '/rules', icon: Zap },
      { label: 'Schedules', href: '/schedules', icon: CalendarClock },
      { label: 'Activity', href: '/logs', icon: ScrollText },
      { label: 'Approvals', href: '/approvals', icon: ClipboardCheck },
      { label: 'Audit Log', href: '/audit-log', icon: History },
      { label: 'Analytics', href: '/dashboard/analytics', icon: BarChart3 },
    ],
  },
  {
    title: 'Settings',
    items: [
      { label: 'Integrations', href: '/integrations', icon: Plug },
      { label: 'Settings', href: '/settings', icon: Settings },
    ],
  },
];

export function Sidebar() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const userName = session?.user?.name ?? session?.user?.email?.split('@')[0] ?? 'User';
  const userInitial = userName.charAt(0).toUpperCase();
  const [pendingCount, setPendingCount] = useState(() => {
    if (typeof window === 'undefined') return 0;
    const saved = sessionStorage.getItem('tinyops_approvalCount');
    return saved ? Number(saved) : 0;
  });
  const [attentionCount, setAttentionCount] = useState(() => {
    if (typeof window === 'undefined') return 0;
    const saved = sessionStorage.getItem('tinyops_attentionCount');
    return saved ? Number(saved) : 0;
  });
  const [approvalStale, setApprovalStale] = useState(false);
  const [attentionStale, setAttentionStale] = useState(false);
  const lastApprovalCount = useRef(pendingCount);
  const lastAttentionCount = useRef(attentionCount);

  useEffect(() => {
    const fetchCount = () => {
      apiClient.getPendingApprovalCount().then((r) => {
        setPendingCount(r.count);
        lastApprovalCount.current = r.count;
        sessionStorage.setItem('tinyops_approvalCount', String(r.count));
        setApprovalStale(false);
      }).catch((e) => {
        console.error(e);
        setPendingCount(lastApprovalCount.current);
        setApprovalStale(true);
      });
    };
    fetchCount();
    const interval = setInterval(fetchCount, 60_000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const fetchAttention = () => {
      apiClient.getPolicyAttentionCount().then((r) => {
        setAttentionCount(r.count);
        lastAttentionCount.current = r.count;
        sessionStorage.setItem('tinyops_attentionCount', String(r.count));
        setAttentionStale(false);
      }).catch((e) => {
        console.error(e);
        setAttentionCount(lastAttentionCount.current);
        setAttentionStale(true);
      });
    };
    fetchAttention();
    const interval = setInterval(fetchAttention, 60_000);
    return () => clearInterval(interval);
  }, []);

  const [orgAvatarUrl, setOrgAvatarUrl] = useState<string | null>(null);
  const [orgName, setOrgName] = useState('TinyOps');
  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    apiClient.getOrgProfile()
      .then((org) => {
        const displayUrl = org?.avatarUrl || org?.githubAvatarUrl;
        if (displayUrl) setOrgAvatarUrl(displayUrl);
        if (org?.name) setOrgName(org.name);
      })
      .catch((e) => { console.error(e); });
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.name !== undefined) setOrgName(detail.name || 'TinyOps');
      if (detail?.avatarUrl !== undefined) {
        setOrgAvatarUrl(detail.avatarUrl);
        setAvatarError(false);
      }
    };
    window.addEventListener('org-profile-updated', handler);
    return () => window.removeEventListener('org-profile-updated', handler);
  }, []);

  const isActive = (item: NavItem) => {
    if (item.exactMatch) return pathname === item.href;
    return pathname === item.href || pathname.startsWith(item.href + '/');
  };

  return (
    <aside className="fixed inset-y-0 left-0 z-30 flex w-[240px] flex-col border-r border-edge bg-surface-primary">
      <div className="flex h-14 items-center gap-2.5 px-5 border-b border-edge">
        {orgAvatarUrl && !avatarError ? (
          <Image
            src={orgAvatarUrl}
            alt={session?.user?.name ? `${session.user.name}'s organization` : 'Organization'}
            width={28}
            height={28}
            className="rounded-lg object-cover ring-1 ring-edge/50"
            onError={() => setAvatarError(true)}
          />
        ) : (
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent" aria-label="Organization profile unavailable">
            <Zap className="h-3.5 w-3.5 text-surface-primary" />
          </div>
        )}
        <span className="text-sm font-semibold tracking-tight truncate max-w-[120px]" title={orgName}>{orgName}</span>
        <span className="ml-auto rounded-full bg-surface-tertiary px-1.5 py-0.5 text-2xs text-content-tertiary font-medium">
          BETA
        </span>
      </div>

      <nav className="flex-1 px-3 py-2 overflow-y-auto">
        {sections.map((section, si) => (
          <div key={si}>
            {section.title && (
              <p className="text-2xs font-medium text-content-tertiary uppercase tracking-wider px-3 pt-5 pb-1.5">
                {section.title}
              </p>
            )}
            <div className="space-y-0.5">
              {section.items.map((item) => {
                const active = isActive(item);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      'group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-150',
                      active
                        ? 'text-content-primary'
                        : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary',
                    )}
                  >
                    {active && (
                      <motion.div
                        layoutId="sidebar-active"
                        className="absolute inset-0 rounded-lg bg-surface-secondary"
                        transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
                      />
                    )}
                    <item.icon className={cn('relative z-10 h-4 w-4', active && 'text-accent')} />
                    <span className="relative z-10">{item.label}</span>
                    {item.label === 'Approvals' && pendingCount > 0 && (
                      <span className="relative z-10 ml-auto h-4 min-w-[16px] rounded-full bg-warning text-2xs text-surface-primary flex items-center justify-center font-medium px-1">
                        {pendingCount}
                      </span>
                    )}
                    {item.label === 'Approvals' && <StaleDot visible={approvalStale} />}
                    {item.label === 'Policies' && attentionCount > 0 && (
                      <span
                        className="relative z-10 ml-auto h-4 min-w-[16px] rounded-full bg-warning text-2xs text-surface-primary flex items-center justify-center font-medium px-1"
                        aria-label={`${attentionCount} ${attentionCount === 1 ? 'policy needs' : 'policies need'} attention`}
                      >
                        {attentionCount > 9 ? '9+' : attentionCount}
                      </span>
                    )}
                    {item.label === 'Policies' && <StaleDot visible={attentionStale} />}
                    {active && item.label !== 'Audit Log' && (
                      <ChevronRight className="relative z-10 ml-auto h-3.5 w-3.5 text-content-tertiary" />
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-edge px-3 py-3 space-y-1">
        <div className="flex items-center gap-3 rounded-lg px-3 py-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-accent/20 text-accent text-xs font-semibold">
            {userInitial}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-content-primary truncate">{userName}</p>
            <p className="text-2xs text-content-tertiary truncate">Free plan</p>
          </div>
        </div>
        <button
          onClick={() => signOut({ callbackUrl: '/' })}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs text-content-tertiary hover:text-danger hover:bg-danger/5 transition-colors"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign out
        </button>
      </div>
    </aside>
  );
}
