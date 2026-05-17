'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { logger } from '@/lib/logger';
import { apiClient, invalidateSessionCache } from '@/lib/api-client';
import {
  LayoutDashboard,
  ShieldCheck,
  ShieldAlert,
  TrendingUp,
  Rocket,
  Zap,
  ScrollText,
  BarChart3,
  Plug,
  Settings,
  CalendarClock,
  ChevronRight,
  ChevronLeft,
  LogOut,
  Shield,
  History,
  ClipboardCheck,
  Users,
  BookOpen,
  Sparkles,
  Activity,
  RefreshCw,
  Lightbulb,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { useSession, signOut } from 'next-auth/react';
import Image from 'next/image';
import { StatusPulse } from '@/components/ui/status-pulse';
import { Badge } from '@/components/ui/badge';
import { LogoMark } from '@/components/brand/logo';
import { Tooltip } from '@/components/ui/tooltip';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { OpsPulse } from '@/components/dashboard/ops-pulse';
import { OperationsHealthDot } from '@/components/dashboard/operations-health-dot';
import { useSidebar } from '@/contexts/sidebar-context';
import { useChangelogStatus } from '@/hooks/use-changelog-status';

interface NavItem {
  label: string;
  href: string;
  icon: typeof LayoutDashboard;
  exactMatch?: boolean;
  shortcut?: string;
}

interface NavSection {
  title?: string;
  items: NavItem[];
}

const sections: NavSection[] = [
  {
    items: [
      { label: 'Home', href: '/dashboard', icon: LayoutDashboard, exactMatch: true, shortcut: 'G H' },
      { label: 'Suggestions', href: '/suggestions', icon: Lightbulb, shortcut: 'G U' },
    ],
  },
  {
    title: 'Protection',
    items: [
      { label: 'PR Health', href: '/dashboard/pr-health', icon: ShieldCheck, shortcut: 'G P' },
      { label: 'Cost Guard', href: '/dashboard/cost-guard', icon: TrendingUp, shortcut: 'G C' },
      { label: 'Deploy Safety', href: '/dashboard/deploy-safety', icon: Rocket, shortcut: 'G D' },
    ],
  },
  {
    title: 'Enforcement',
    items: [
      { label: 'Policies', href: '/policies', icon: Shield },
      { label: 'Coverage gaps', href: '/policies/gaps', icon: ShieldAlert },
    ],
  },
  {
    title: 'Tools',
    items: [
      { label: 'All Rules', href: '/rules', icon: Zap, shortcut: 'G R' },
      { label: 'Schedules', href: '/schedules', icon: CalendarClock },
      { label: 'Activity', href: '/logs', icon: ScrollText },
      { label: 'Approvals', href: '/approvals', icon: ClipboardCheck, shortcut: 'G A' },
      { label: 'Audit Log', href: '/audit-log', icon: History, shortcut: 'G L' },
      { label: 'Analytics', href: '/dashboard/analytics', icon: BarChart3 },
    ],
  },
  {
    title: 'Settings',
    items: [
      { label: 'Integrations', href: '/integrations', icon: Plug },
      { label: 'Team', href: '/team', icon: Users },
      { label: 'System Health', href: '/health', icon: Activity },
      { label: 'Settings', href: '/settings', icon: Settings, shortcut: 'G S' },
    ],
  },
];

export function Sidebar() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const { collapsed, toggle, mobileOpen, setMobileOpen } = useSidebar();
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
  const [failingRulesCount, setFailingRulesCount] = useState(0);
  const [gapCount, setGapCount] = useState(0);
  const [healthStatus, setHealthStatus] = useState<{ reliabilityRate: number | null; recentErrorCount: number } | null>(null);
  const [healthStale, setHealthStale] = useState(false);
  const [suggestionCount, setSuggestionCount] = useState(0);
  const [failingAcked, setFailingAcked] = useState(() => {
    if (typeof window === 'undefined') return 0;
    return Number(localStorage.getItem('tinyops:rules-badge-ack') ?? '0');
  });
  const lastApprovalCount = useRef(pendingCount);
  const lastAttentionCount = useRef(attentionCount);

  useEffect(() => {
    const poll = () => {
      if (typeof document !== 'undefined' && document.hidden) return;

      apiClient.getPendingApprovalCount().then((r) => {
        setPendingCount(r.count);
        lastApprovalCount.current = r.count;
        sessionStorage.setItem('tinyops_approvalCount', String(r.count));
        setApprovalStale(false);
      }).catch(() => {
        setPendingCount(lastApprovalCount.current);
        setApprovalStale(true);
      });

      apiClient.getPolicyAttentionCount().then((r) => {
        setAttentionCount(r.count);
        lastAttentionCount.current = r.count;
        sessionStorage.setItem('tinyops_attentionCount', String(r.count));
        setAttentionStale(false);
      }).catch(() => {
        setAttentionCount(lastAttentionCount.current);
        setAttentionStale(true);
      });

      apiClient.getRuleHealthCounts().then((counts) => {
        setFailingRulesCount(counts.failing);
      }).catch((err) => { logger.error('Failed to load sidebar unread counts', { err }); });

      apiClient.hasEnforcementGaps().then((r) => {
        setGapCount(r.activeGaps);
      }).catch((err) => { logger.error('Failed to load sidebar status', { err }); });

      apiClient.getPolicyHealthStatus()
        .then((health) => { setHealthStatus(health); setHealthStale(false); })
        .catch(() => { setHealthStale(true); });

      apiClient.getSuggestionCount()
        .then((r) => { setSuggestionCount(r.count); })
        .catch(() => { void 0; });
    };

    poll();
    const interval = setInterval(poll, 60_000);
    const handleVisibility = () => { if (!document.hidden) poll(); };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('tinyops:integrations-changed', poll);
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', handleVisibility); window.removeEventListener('tinyops:integrations-changed', poll); };
  }, []);

  const [orgAvatarUrl, setOrgAvatarUrl] = useState<string | null>(null);
  const [orgName, setOrgName] = useState('TinyOps');
  const [orgPlan, setOrgPlan] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState(false);
  const [orgLoadFailed, setOrgLoadFailed] = useState(false);
  const hasAutoRetriedOnNavRef = useRef(false);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);

  const fetchOrgProfile = useCallback(() => {
    apiClient.getOrgProfile()
      .then((org) => {
        const displayUrl = org?.avatarUrl || org?.githubAvatarUrl;
        if (displayUrl) setOrgAvatarUrl(displayUrl);
        if (org?.name) setOrgName(org.name);
        if (org?.plan) setOrgPlan(org.plan);
        setOrgLoadFailed(false);
      })
      .catch((e) => { console.error(e); setOrgLoadFailed(true); });
  }, []);

  useEffect(() => { fetchOrgProfile(); }, [fetchOrgProfile]);

  useEffect(() => {
    if (orgLoadFailed && !hasAutoRetriedOnNavRef.current) {
      hasAutoRetriedOnNavRef.current = true;
      fetchOrgProfile();
    }
  }, [pathname, orgLoadFailed, fetchOrgProfile]);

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

  const [latestEntryDate, setLatestEntryDate] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/changelog/latest')
      .then((r) => r.json())
      .then((data) => { if (data?.date) setLatestEntryDate(data.date); })
      .catch((err) => { logger.error('Failed to load sidebar unread counts', { err }); });
  }, []);
  const { hasUnread: changelogUnread } = useChangelogStatus(latestEntryDate);

  const allHrefs = sections.flatMap((s) => s.items.map((i) => i.href.split('?')[0]));
  const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const isActive = (item: NavItem) => {
    if (item.exactMatch) return pathname === item.href;
    if (item.href.includes('?')) {
      const [path, qs] = item.href.split('?');
      if (pathname !== path) return false;
      const params = new URLSearchParams(qs);
      for (const [key, value] of params) {
        if (searchParams?.get(key) !== value) return false;
      }
      return true;
    }
    if (pathname === item.href) return true;
    if (pathname.startsWith(item.href + '/')) {
      const hasMoreSpecific = allHrefs.some((h) => h !== item.href && h.startsWith(item.href + '/') && pathname.startsWith(h));
      return !hasMoreSpecific;
    }
    return false;
  };

  const handleNavClick = (item: NavItem) => {
    if (mobileOpen) setMobileOpen(false);
    if (item.label === 'All Rules' && failingRulesCount > 0) {
      setFailingAcked(failingRulesCount);
      localStorage.setItem('tinyops:rules-badge-ack', String(failingRulesCount));
    }
  };

  const sidebarContent = (
    <>
      <div className={cn('flex h-14 items-center gap-2.5 border-b border-edge', collapsed ? 'justify-center px-2' : 'px-5')}>
        <div className="flex flex-col items-center">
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
            <LogoMark size="sm" />
          )}
          {orgLoadFailed && !orgAvatarUrl && (
            <button
              onClick={fetchOrgProfile}
              className="mt-1 flex items-center gap-1 text-2xs text-warning hover:text-warning/80 transition-colors rounded px-1.5 py-1 min-h-[28px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
              aria-label="Retry loading organization profile"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Retry</span>
            </button>
          )}
        </div>
        {!collapsed && (
          <>
            <span className="text-sm font-semibold tracking-tight truncate max-w-[120px]" title={orgName}>{orgName}</span>
            <span className="ml-auto rounded-full bg-surface-tertiary px-1.5 py-0.5 text-2xs text-content-tertiary font-medium">
              BETA
            </span>
          </>
        )}
      </div>

      <OperationsHealthDot collapsed={collapsed} />

      <nav className="flex-1 px-2 py-2 overflow-y-auto">
        {sections.map((section, si) => (
          <div key={si}>
            {section.title && !collapsed && (
              <div className="flex items-center gap-2 px-3 pt-5 pb-1.5">
                <span className="text-[11px] font-medium text-content-tertiary uppercase tracking-wider">
                  {section.title}
                </span>
                <div className="flex-1 h-px bg-edge/30" />
              </div>
            )}
            {section.title && collapsed && (
              <div className="mx-2 my-2 h-px bg-edge/30" />
            )}
            <div className="space-y-0.5">
              {section.items.map((item) => {
                const active = isActive(item);
                const navLink = (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => handleNavClick(item)}
                    className={cn(
                      'group relative flex items-center rounded-lg text-sm transition-colors duration-150',
                      collapsed ? 'justify-center px-2 py-2' : 'gap-3 px-3 py-2',
                      active
                        ? 'text-content-primary'
                        : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary',
                    )}
                  >
                    {active && (
                      <>
                        <motion.div
                          layoutId="sidebar-active"
                          className="absolute inset-0 rounded-lg bg-surface-secondary"
                          transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
                        />
                        <motion.div
                          layoutId="sidebar-accent"
                          className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-accent"
                          transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
                        />
                      </>
                    )}
                    <item.icon className={cn('relative z-10 h-4 w-4 shrink-0', active && 'text-accent')} />
                    {!collapsed && <span className="relative z-10">{item.label}</span>}
                    {!collapsed && item.label === 'Approvals' && pendingCount > 0 && (
                      <span className="relative z-10 ml-auto h-4 min-w-[16px] rounded-full bg-warning text-2xs text-surface-primary flex items-center justify-center font-medium px-1">
                        {pendingCount}
                      </span>
                    )}
                    {!collapsed && item.label === 'Approvals' && approvalStale && (
                      <div className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse" role="status" aria-label="Data may be outdated" />
                    )}
                    {collapsed && item.label === 'Approvals' && pendingCount > 0 && (
                      <div className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-warning z-10" />
                    )}
                    {!collapsed && item.label === 'Suggestions' && suggestionCount > 0 && (
                      <span className="relative z-10 ml-auto h-4 min-w-[16px] rounded-full bg-accent text-2xs text-white flex items-center justify-center font-medium px-1">
                        {suggestionCount > 9 ? '9+' : suggestionCount}
                      </span>
                    )}
                    {collapsed && item.label === 'Suggestions' && suggestionCount > 0 && (
                      <div className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-accent z-10" />
                    )}
                    {!collapsed && item.label === 'Policies' && attentionCount > 0 && (
                      <span
                        className="relative z-10 ml-auto h-4 min-w-[16px] rounded-full bg-warning text-2xs text-surface-primary flex items-center justify-center font-medium px-1"
                        aria-label={`${attentionCount} ${attentionCount === 1 ? 'policy needs' : 'policies need'} attention`}
                      >
                        {attentionCount > 9 ? '9+' : attentionCount}
                      </span>
                    )}
                    {!collapsed && item.label === 'Policies' && (attentionStale || healthStale) && (
                      <div className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse" role="status" aria-label="Data may be outdated" />
                    )}
                    {!collapsed && item.label === 'Policies' && healthStatus !== null && healthStatus.reliabilityRate !== null && healthStatus.reliabilityRate < 95 && (
                      <StatusPulse
                        status={healthStatus.reliabilityRate < 50 ? 'critical' : 'warning'}
                        size="sm"
                      />
                    )}
                    {collapsed && item.label === 'Policies' && attentionCount > 0 && (
                      <div className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-warning z-10" />
                    )}
                    {!collapsed && item.label === 'All Rules' && failingRulesCount > 0 && failingRulesCount !== failingAcked && (
                      <span className="relative z-10 ml-auto h-4 min-w-[16px] rounded-full bg-danger text-2xs text-white flex items-center justify-center font-medium px-1">
                        {failingRulesCount > 9 ? '9+' : failingRulesCount}
                      </span>
                    )}
                    {collapsed && item.label === 'All Rules' && failingRulesCount > 0 && failingRulesCount !== failingAcked && (
                      <div className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-danger z-10" />
                    )}
                    {!collapsed && item.label === 'Activity' && failingRulesCount > 0 && (
                      <div className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse" role="status" aria-label="Data may be outdated" />
                    )}
                    {collapsed && item.label === 'Activity' && failingRulesCount > 0 && (
                      <div className="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-warning z-10" />
                    )}
                    {!collapsed && item.label === 'Coverage gaps' && gapCount > 0 && (
                      <span className="relative z-10 ml-auto h-4 min-w-[16px] rounded-full bg-warning text-2xs text-surface-primary flex items-center justify-center font-medium px-1">
                        {gapCount > 9 ? '9+' : gapCount}
                      </span>
                    )}
                    {collapsed && item.label === 'Coverage gaps' && gapCount > 0 && (
                      <div className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-warning z-10" />
                    )}
                    {!collapsed && active && item.label !== 'Audit Log' && (
                      <ChevronRight className="relative z-10 ml-auto h-3.5 w-3.5 text-content-tertiary" />
                    )}
                    {!collapsed && !active && item.shortcut && item.label !== 'Approvals' && item.label !== 'Policies' && (
                      <span className="relative z-10 ml-auto hidden lg:flex items-center gap-px">
                        {item.shortcut.split(' ').map((key) => (
                          <kbd
                            key={key}
                            className="inline-flex h-3.5 min-w-[14px] items-center justify-center rounded border border-edge/40 px-0.5 text-[9px] font-mono text-content-tertiary/50"
                          >
                            {key}
                          </kbd>
                        ))}
                      </span>
                    )}
                  </Link>
                );

                if (collapsed) {
                  return (
                    <Tooltip key={item.href} content={item.label} side="right">
                      {navLink}
                    </Tooltip>
                  );
                }

                const showDegradedText = item.label === 'Policies' &&
                  healthStatus !== null &&
                  healthStatus.reliabilityRate !== null &&
                  healthStatus.reliabilityRate < 50;

                return showDegradedText ? (
                  <div key={item.href}>
                    {navLink}
                    <span className="text-2xs text-warning pl-8 -mt-1 block">
                      Enforcement degraded
                    </span>
                  </div>
                ) : navLink;
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="px-2 py-1">
        <button
          onClick={toggle}
          className="flex w-full items-center justify-center rounded-lg py-2 text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary transition-colors"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </button>
      </div>

      <div className={cn('border-t border-edge px-2 py-3 space-y-1', collapsed && 'px-1')}>
        <div className={cn('flex items-center rounded-lg', collapsed ? 'justify-center px-1 py-2' : 'gap-3 px-3 py-2')}>
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-accent/20 text-accent text-xs font-semibold shrink-0">
            {userInitial}
          </div>
          {!collapsed && (
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-xs font-medium text-content-primary truncate">{userName}</p>
                <Link href="/settings?tab=team" className="text-2xs capitalize text-content-tertiary bg-surface-secondary px-1.5 py-0.5 rounded-full hover:text-content-secondary transition-colors">
                  {session?.user?.orgRole ?? 'member'}
                </Link>
              </div>
              <Link
                href="/settings?tab=billing"
                className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors truncate block capitalize"
              >
                {orgPlan ? `${orgPlan} plan` : ' '}
              </Link>
            </div>
          )}
        </div>
        {collapsed ? (
          <>
            <OpsPulse collapsed />
            <Tooltip content="What's New" side="right">
              <Link
                href="/changelog"
                className="relative flex w-full items-center justify-center rounded-lg px-1 py-2 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {changelogUnread && (
                  <div className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-accent z-10" />
                )}
              </Link>
            </Tooltip>
            <Tooltip content="Docs" side="right">
              <a
                href="https://docs.tinyops.cc"
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center justify-center rounded-lg px-1 py-2 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
              >
                <BookOpen className="h-3.5 w-3.5" />
              </a>
            </Tooltip>
            <Tooltip content="Sign out" side="right">
              <button
                onClick={() => setShowSignOutConfirm(true)}
                className="flex w-full items-center justify-center rounded-lg px-1 py-2 text-xs text-content-tertiary hover:text-danger hover:bg-danger/5 transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </>
        ) : (
          <>
            <OpsPulse collapsed={false} />
            <Link
              href="/changelog"
              className="relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
            >
              <Sparkles className="h-3.5 w-3.5" />
              What&apos;s New
              {changelogUnread && (
                <span className="absolute top-1.5 left-6 h-1.5 w-1.5 rounded-full bg-accent" />
              )}
            </Link>
            <a
              href="https://docs.tinyops.cc"
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Docs
            </a>
            <button
              onClick={() => setShowSignOutConfirm(true)}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs text-content-tertiary hover:text-danger hover:bg-danger/5 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </>
        )}
      </div>
    </>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 flex-col border-r border-edge bg-surface-primary transition-[width] duration-200 ease-[var(--ease-in-out)] will-change-[width]',
          'max-lg:hidden flex',
          collapsed ? 'w-12' : 'w-[240px]',
        )}
      >
        {sidebarContent}
      </aside>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-[240px] flex-col border-r border-edge bg-surface-primary transition-transform duration-200 lg:hidden',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        {sidebarContent}
      </aside>

      <ConfirmationModal
        open={showSignOutConfirm}
        onCancel={() => setShowSignOutConfirm(false)}
        onConfirm={() => { invalidateSessionCache(); signOut({ callbackUrl: '/' }); }}
        title="Sign out"
        description="Are you sure you want to sign out? You'll need to log in again to access your dashboard."
        confirmLabel="Sign out"
        variant="warning"
        icon={<LogOut className="h-5 w-5 text-warning" />}
        subtext={null}
      />
    </>
  );
}
