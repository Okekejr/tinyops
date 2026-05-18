'use client';

import { Suspense, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { apiClient } from '@/lib/api-client';
import { useRepoContext } from '@/contexts/repo-context';
import { ScopeBadge } from '@/components/dashboard/scope-badge';
import { FeatureCallout } from '@/components/dashboard/feature-callout';
import {
  Plus,
  Clock,
  Webhook,
  RefreshCw,
  MoreHorizontal,
  Play,
  Trash2,
  Search,
  Zap,
  Shield,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  Eye,
  FolderGit2,
  X,
  AlertTriangle,
  ChevronUp,
  ChevronDown,
  Square,
  CheckSquare,
  PauseCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar } from '@/components/ui/avatar';
import { StatBar } from '@/components/ui/stat-bar';
import { PageHeader } from '@/components/ui/page-header';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { Tooltip } from '@/components/ui/tooltip';
import { PageTransition } from '@/components/ui/motion';
import { usePermissions } from '@/hooks/use-permissions';
import { useSession } from 'next-auth/react';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';
import { formatErrorForUser } from '@/lib/format-error';
import { showErrorToast } from '@/lib/error-toast';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusPulse } from '@/components/ui/status-pulse';
import { getCachedDeliveries, setCachedDeliveries } from '@/lib/webhook-delivery-cache';
import type { TeamMember, ValidationWarning } from '@tinyops/shared';
import { ValidationWarningsProvider } from '@/components/providers/validation-warnings-provider';
import { ConfigDegradationBanner } from '@/components/rules/config-degradation-banner';
import { RuleConfigStatus } from '@/components/rules/rule-config-status';
import { useBillingStatus } from '@/contexts/billing-status-context';

import { describeScheduleGuard, getScheduleLabel } from '@/lib/schedule-utils';
import { logger } from '@/lib/logger';
import { safeLocalStorage } from '@/lib/safe-storage';

const triggerIcons = {
  schedule: Clock,
  webhook: Webhook,
  poll: RefreshCw,
};

const triggerColors = {
  schedule: 'accent' as const,
  webhook: 'warning' as const,
  poll: 'default' as const,
};

const statusColors = {
  success: 'success' as const,
  failure: 'danger' as const,
  skipped: 'default' as const,
  timeout: 'warning' as const,
  running: 'accent' as const,
};

interface RuleRow {
  id: string;
  name: string;
  triggerType: string;
  triggerConfig: { type?: string; cron?: string; event?: string; interval?: string; source?: string };
  mode: string;
  lastStatus: string | null;
  lastRunAt: string | null;
  runCount: number;
  packId: string | null;
  lastWebhookReceivedAt?: string | null;
  conditionRepo: string | null;
  actionRepo: string | null;
  scheduleGuard: unknown;
  schedulerStatus?: string | null;
  createdBy: string | null;
  disabledByDowngrade?: boolean;
  source?: string | null;
}

function getRuleRepo(rule: RuleRow): string | null {
  return rule.actionRepo ?? rule.conditionRepo ?? null;
}

function RepoBadge({ rule, onFilter, getLabel }: { rule: RuleRow; onFilter?: (repo: string) => void; getLabel?: (repo: string) => string }) {
  const repo = getRuleRepo(rule);
  if (!repo) return null;

  const displayName = getLabel ? getLabel(repo) : (repo.includes('/') ? repo.split('/').pop() ?? repo : repo);

  const tooltipText = onFilter ? `Filter by ${repo}` : repo;
  const dualTooltip = rule.conditionRepo && rule.actionRepo && rule.conditionRepo !== rule.actionRepo
    ? `Acts on ${rule.actionRepo} · Reads from ${rule.conditionRepo}`
    : tooltipText;

  return (
    <button
      type="button"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onFilter?.(repo); }}
      className="group/badge relative hidden md:inline-flex items-center gap-1 rounded-full bg-surface-tertiary px-2 py-0.5 text-2xs font-mono text-content-secondary max-w-[120px] min-w-[60px] hover:bg-accent/10 transition-colors"
      aria-label={dualTooltip}
    >
      <FolderGit2 className="h-2.5 w-2.5 text-content-tertiary shrink-0" />
      <span className="truncate">{displayName}</span>
      <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2 py-1 rounded bg-surface-secondary border border-edge text-2xs text-content-secondary whitespace-nowrap opacity-0 group-hover/badge:opacity-100 group-focus-within/badge:opacity-100 transition-opacity pointer-events-none z-20">
        {dualTooltip}
      </span>
    </button>
  );
}

function EmptyState() {
  const prefersReducedMotion = useReducedMotion();
  const { canSetRulesLive } = usePermissions();
  return (
    <motion.div
      initial={prefersReducedMotion ? {} : { opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
      className="flex flex-col items-center justify-center py-24"
    >
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mb-6">
        <Zap className="h-7 w-7 text-accent" />
      </div>
      <h2 className="text-lg font-semibold text-content-primary mb-2">No rules yet</h2>
      <p className="text-sm text-content-tertiary mb-8 max-w-sm text-center leading-relaxed">
        Rules connect your dev stack with simple trigger → condition → action logic.
        {canSetRulesLive ? ' Create your first rule to get started.' : ' Draft your first rule to get started.'}
      </p>
      <Link href="/rules/new">
        <Button size="lg">
          <Plus className="h-4 w-4" />
          {canSetRulesLive ? 'Create your first rule' : 'Draft your first rule'}
        </Button>
      </Link>
      {!canSetRulesLive && (
        <p className="text-xs text-content-tertiary mt-3 max-w-xs text-center">
          Rules you create start in shadow mode so you can test them safely. When ready, share with your admin to activate.
        </p>
      )}
    </motion.div>
  );
}

function RuleDropdown({ rule, onToggle, onDelete, canToggle, canDelete }: { rule: RuleRow; onToggle: () => void; onDelete: () => void; canToggle: boolean; canDelete: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(!open); }}
        className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-surface-tertiary transition-colors"
      >
        <MoreHorizontal className="h-4 w-4 text-content-tertiary" />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -4 }}
            transition={{ duration: 0.12 }}
            className="absolute right-0 top-full mt-1 z-50 w-44 rounded-lg border border-edge bg-surface-secondary shadow-lg py-1"
          >
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); router.push(`/rules/${rule.id}`); }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:bg-surface-tertiary transition-colors"
            >
              <Eye className="h-3.5 w-3.5" /> View details
            </button>
            {canToggle ? (
              <button
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); onToggle(); }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:bg-surface-tertiary transition-colors"
              >
                {rule.mode !== 'disabled' ? <ToggleLeft className="h-3.5 w-3.5" /> : <ToggleRight className="h-3.5 w-3.5" />}
                {rule.mode !== 'disabled' ? 'Disable' : 'Enable'}
              </button>
            ) : (
              <button
                type="button"
                disabled
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-tertiary cursor-not-allowed opacity-50"
              >
                {rule.mode !== 'disabled' ? <ToggleLeft className="h-3.5 w-3.5" /> : <ToggleRight className="h-3.5 w-3.5" />}
                <span>{rule.mode !== 'disabled' ? 'Disable' : 'Enable'}</span>
                <span className="ml-auto text-2xs">Admin</span>
              </button>
            )}
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); router.push(`/rules/${rule.id}?test=true`); }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:bg-surface-tertiary transition-colors"
            >
              <Play className="h-3.5 w-3.5" /> Test run
            </button>
            {canDelete ? (
              <>
                <div className="my-1 border-t border-edge" />
                <button
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); onDelete(); }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-danger hover:bg-danger/5 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
              </>
            ) : (
              <>
                <div className="my-1 border-t border-edge" />
                <button
                  type="button"
                  disabled
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-tertiary cursor-not-allowed opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                  <span className="ml-auto text-2xs">Admin</span>
                </button>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function RulesPage() {
  return (
    <Suspense fallback={null}>
      <RulesPageContent />
    </Suspense>
  );
}

function RulesPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { canToggleRules, canDeleteRules, canSetRulesLive, canToggleRule, canEditRule, role } = usePermissions();
  const { billingStatus, refresh: refreshBilling } = useBillingStatus();
  const maxRules = billingStatus?.usage?.rules?.limit ?? -1;
  const rulesUsed = billingStatus?.usage?.rules?.used ?? 0;
  const [search, setSearch] = useState('');
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [warnings, setWarnings] = useState<ValidationWarning[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RuleRow | null>(null);
  const { activeRepo: repoFilter, setRepo: updateRepoFilter } = useRepoContext();
  const prefersReducedMotion = useReducedMotion();

  const [sortKey, setSortKey] = useState<'name' | 'lastRunAt' | 'lastStatus' | 'runCount'>(
    (searchParams.get('sort') as 'name' | 'lastRunAt' | 'lastStatus' | 'runCount') ?? 'name',
  );
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(
    (searchParams.get('dir') as 'asc' | 'desc') ?? 'asc',
  );
  const [modeFilter, setModeFilter] = useState<'all' | 'live' | 'shadow' | 'disabled'>('all');
  const [triggerFilter, setTriggerFilter] = useState<'all' | 'poll' | 'webhook' | 'schedule'>('all');
  const [rulesPage, setRulesPage] = useState(1);
  const RULES_PAGE_SIZE = 20;
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteTarget, setBulkDeleteTarget] = useState<RuleRow[] | null>(null);
  const [members, setMembers] = useState<Map<string, TeamMember>>(new Map());
  const [showIntro, setShowIntro] = useState(false);
  const { data: session } = useSession();
  const currentUserId = (session as { user?: { id?: string } })?.user?.id;
  const [dismissedMigrationBanner, setDismissedMigrationBanner] = useState(() => {
    if (typeof window === 'undefined') return true;
    return safeLocalStorage.getItem('tinyops_rules_migration_v1') === '1';
  });
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);
  const [deliveriesFailed, setDeliveriesFailed] = useState(false);
  const deliveryAbortRef = useRef<AbortController | null>(null);
  const chipBarRef = useRef<HTMLDivElement>(null);
  const [showRightFade, setShowRightFade] = useState(false);
  const [showLeftFade, setShowLeftFade] = useState(false);

  const updateScrollFades = useCallback(() => {
    const el = chipBarRef.current;
    if (!el) return;
    setShowLeftFade(el.scrollLeft > 0);
    setShowRightFade(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);

  const handleChipKeyDown = useCallback((e: React.KeyboardEvent) => {
    const chips = Array.from((e.currentTarget as HTMLElement).querySelectorAll('[role="radio"]')) as HTMLButtonElement[];
    const currentIndex = chips.findIndex((c) => c === document.activeElement);
    if (currentIndex === -1) return;

    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % chips.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + chips.length) % chips.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = chips.length - 1;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      chips[nextIndex].focus();
    }
  }, []);

  useEffect(() => {
    return () => { deliveryAbortRef.current?.abort(); };
  }, []);

  const fetchDeliveries = useCallback((webhookIds: string[]) => {
    deliveryAbortRef.current?.abort();
    const controller = new AbortController();
    deliveryAbortRef.current = controller;

    const cached = getCachedDeliveries();
    if (cached) {
      setRules((prev) =>
        prev.map((r) => (r.id in cached ? { ...r, lastWebhookReceivedAt: cached[r.id] } : r)),
      );
    }

    setDeliveriesLoading(true);
    setDeliveriesFailed(false);
    apiClient
      .getRuleDeliveriesBatch(webhookIds, controller.signal)
      .then((results) => {
        if (controller.signal.aborted) return;
        setCachedDeliveries(results);
        setRules((prev) =>
          prev.map((r) => (r.id in results ? { ...r, lastWebhookReceivedAt: results[r.id] } : r)),
        );
      })
      .catch((e) => {
        if (e.name === 'AbortError') return;
        setDeliveriesFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setDeliveriesLoading(false);
      });
  }, []);

  const fetchRules = useCallback(() => {
    apiClient.getRules()
      .then((res) => {
        const mapped = (res.data ?? []).map((r) => ({
          id: r.id,
          name: r.name,
          triggerType: r.triggerType,
          triggerConfig: r.triggerConfig ?? {},
          mode: r.mode ?? 'live',
          lastStatus: r.lastStatus ?? null,
          lastRunAt: r.lastRunAt ?? null,
          runCount: r.runCount ?? 0,
          packId: r.packId ?? null,
          conditionRepo: r.conditionConfig?.repo ?? null,
          actionRepo: r.actionConfig?.repo ?? null,
          scheduleGuard: r.scheduleGuard ?? null,
          schedulerStatus: r.schedulerStatus ?? null,
          disabledByDowngrade: r.disabledByDowngrade ?? false,
          createdBy: r.createdBy ?? null,
          source: r.source ?? null,
        }));
        setRules(mapped);
        setWarnings(res.warnings ?? []);

        const webhookRules = mapped.filter((r) => r.triggerType === 'webhook' && r.triggerConfig?.source === 'generic');
        if (webhookRules.length > 0) {
          fetchDeliveries(webhookRules.map((r) => r.id));
        }
      })
      .catch((e) => { setRules([]); setWarnings([]); setError(formatErrorForUser(e)); })
      .finally(() => setLoading(false));
  }, [fetchDeliveries]);

  const fetchRulesRef = useRef(fetchRules);
  useEffect(() => { fetchRulesRef.current = fetchRules; }, [fetchRules]);

  useEffect(() => { fetchRules(); refreshBilling(); }, [fetchRules, refreshBilling]);

  const hasRetryingRules = rules.some((r) => r.schedulerStatus === 'registration_failed');
  useEffect(() => {
    if (!hasRetryingRules) return;
    const interval = setInterval(() => fetchRulesRef.current(), 30_000);
    return () => clearInterval(interval);
  }, [hasRetryingRules]);

  useEffect(() => {
    window.addEventListener('tinyops:integrations-changed', fetchRules);
    return () => window.removeEventListener('tinyops:integrations-changed', fetchRules);
  }, [fetchRules]);

  useEffect(() => {
    apiClient.getTeamMembers()
      .then((res) => {
        const map = new Map<string, TeamMember>();
        res.data.forEach((member) => map.set(member.userId, member));
        setMembers(map);
      })
      .catch((err) => { logger.error('Failed to load team member avatars', { err }); });
  }, []);

  useEffect(() => {
    if (loading || rules.length === 0) return;
    const seen = safeLocalStorage.getItem('tinyops:tools-intro-seen');
    if (seen) return;
    setShowIntro(true);
  }, [loading, rules.length]);

  const repoCount = useMemo(() => {
    const repos = new Set<string>();
    rules.forEach((r) => { const repo = getRuleRepo(r); if (repo) repos.add(repo); });
    return repos.size;
  }, [rules]);

  const updateSort = useCallback((key: typeof sortKey) => {
    const newDir = sortKey === key && sortDir === 'asc' ? 'desc' : 'asc';
    setSortKey(key);
    setSortDir(newDir);
    const params = new URLSearchParams(window.location.search);
    params.set('sort', key);
    params.set('dir', newDir);
    window.history.replaceState({}, '', `?${params}`);
  }, [sortKey, sortDir]);

  const toggleSelection = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleBulkSetMode = useCallback(async (newMode: 'live' | 'shadow' | 'disabled') => {
    const ids = Array.from(selectedIds);
    const results = await Promise.allSettled(
      ids.map((id) => apiClient.setRuleMode(id, newMode)),
    );
    const succeeded = results.filter((r) => r.status === 'fulfilled').length;
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed === 0) {
      const label = newMode === 'disabled' ? 'disabled' : newMode === 'shadow' ? 'enabled in shadow mode' : 'enabled';
      toast.success(`${succeeded} rule${succeeded !== 1 ? 's' : ''} ${label}`, {
        duration: 8000,
        action: {
          label: 'Undo',
          onClick: () => {
            Promise.allSettled(ids.map((id) => apiClient.setRuleMode(id, newMode === 'disabled' ? 'live' : 'disabled')))
              .then(() => fetchRules());
          },
        },
      });
    } else {
      toast.error(`${succeeded} succeeded, ${failed} failed. Check permissions.`);
    }
    setSelectedIds(new Set());
    fetchRules();
  }, [selectedIds, fetchRules]);

  const handleBulkDelete = useCallback(async () => {
    if (!bulkDeleteTarget) return;
    const results = await Promise.allSettled(
      bulkDeleteTarget.map((r) => apiClient.deleteRule(r.id)),
    );
    const succeeded = results.filter((r) => r.status === 'fulfilled').length;
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed === 0) {
      toast.success(`${succeeded} rule${succeeded !== 1 ? 's' : ''} deleted`);
    } else {
      toast.error(`${succeeded} deleted, ${failed} failed.`);
    }
    setSelectedIds(new Set());
    setBulkDeleteTarget(null);
    fetchRules();
  }, [bulkDeleteTarget, fetchRules]);

  const handleToggle = async (ruleId: string) => {
    const current = rules.find((r) => r.id === ruleId);
    if (!current) return;
    if (!canToggleRule(current.createdBy, current.mode)) {
      toast.error('Only admins can enable this rule. Open the rule to request activation.');
      return;
    }
    const newMode = current.mode === 'disabled' ? 'live' : 'disabled';
    setRules((prev) => prev.map((r) => r.id === ruleId ? { ...r, mode: newMode } : r));
    try {
      await apiClient.toggleRule(ruleId);
      toast.success(newMode === 'live' ? 'Rule enabled' : 'Rule disabled');
    } catch (err) {
      setRules((prev) => prev.map((r) => r.id === ruleId ? { ...r, mode: current.mode } : r));
      showErrorToast(err);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiClient.deleteRule(deleteTarget.id);
      setRules((prev) => prev.filter((r) => r.id !== deleteTarget.id));
    } catch (e) { showErrorToast(e); }
    setDeleteTarget(null);
  };

  const showEmpty = !loading && rules.length === 0;

  const repoGroups = useMemo(() => {
    const map = new Map<string, number>();
    rules.forEach((r) => {
      const repo = getRuleRepo(r);
      if (repo) map.set(repo, (map.get(repo) ?? 0) + 1);
    });
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([repo, count]) => ({ repo, count }));
  }, [rules]);

  const shortNameCollisions = useMemo(() => {
    const shorts = new Map<string, number>();
    repoGroups.forEach(({ repo }) => {
      const short = repo.includes('/') ? repo.split('/').pop()! : repo;
      shorts.set(short, (shorts.get(short) ?? 0) + 1);
    });
    return shorts;
  }, [repoGroups]);

  function getChipLabel(repo: string): string {
    const short = repo.includes('/') ? repo.split('/').pop()! : repo;
    return (shortNameCollisions.get(short) ?? 0) > 1 ? repo : short;
  }

  useEffect(() => {
    updateScrollFades();
    const el = chipBarRef.current;
    el?.addEventListener('scroll', updateScrollFades, { passive: true });
    window.addEventListener('resize', updateScrollFades);
    return () => {
      el?.removeEventListener('scroll', updateScrollFades);
      window.removeEventListener('resize', updateScrollFades);
    };
  }, [updateScrollFades, repoGroups]);

  const activeFilter = searchParams.get('filter');

  const degradedRuleIds = useMemo(() => new Set(warnings.map(w => w.ruleId)), [warnings]);

  const filtered = rules.filter((r) => {
    if (activeFilter === 'downgraded' && !r.disabledByDowngrade) return false;
    if (activeFilter === 'scheduler_failed' && r.schedulerStatus !== 'registration_failed') return false;
    if (activeFilter === 'scheduler_pending' && r.schedulerStatus !== 'pending_registration') return false;
    if (activeFilter === 'timeout' && r.lastStatus !== 'timeout') return false;
    if (activeFilter === 'config_issue' && !degradedRuleIds.has(r.id)) return false;
    if (modeFilter !== 'all' && r.mode !== modeFilter) return false;
    if (triggerFilter !== 'all' && r.triggerType !== triggerFilter) return false;
    const q = search.toLowerCase();
    const repo = getRuleRepo(r) ?? '';
    const matchesSearch = r.name.toLowerCase().includes(q) || repo.toLowerCase().includes(q);
    const matchesRepo = !repoFilter || !repo || repo === repoFilter;
    return matchesSearch && matchesRepo;
  });

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1;
      switch (sortKey) {
        case 'name':
          return dir * a.name.localeCompare(b.name);
        case 'lastRunAt': {
          const aTime = a.lastRunAt ? new Date(a.lastRunAt).getTime() : 0;
          const bTime = b.lastRunAt ? new Date(b.lastRunAt).getTime() : 0;
          return dir * (aTime - bTime);
        }
        case 'lastStatus': {
          const order = { failure: 0, timeout: 1, running: 2, success: 3, skipped: 4 };
          const aOrder = a.lastStatus ? (order[a.lastStatus as keyof typeof order] ?? 5) : 6;
          const bOrder = b.lastStatus ? (order[b.lastStatus as keyof typeof order] ?? 5) : 6;
          return dir * (aOrder - bOrder);
        }
        case 'runCount':
          return dir * (a.runCount - b.runCount);
        default:
          return 0;
      }
    });
  }, [filtered, sortKey, sortDir]);

  const totalRulesPages = Math.max(1, Math.ceil(sorted.length / RULES_PAGE_SIZE));
  const paginatedRules = sorted.slice((rulesPage - 1) * RULES_PAGE_SIZE, rulesPage * RULES_PAGE_SIZE);

  useEffect(() => { setRulesPage(1); }, [search, repoFilter, modeFilter, triggerFilter, activeFilter]);

  const stats = useMemo(() => {
    if (filtered.length === 0) return [];
    const failing = filtered.filter((r) => r.lastStatus === 'failure' && r.mode !== 'disabled').length;
    const disabled = filtered.filter((r) => r.mode === 'disabled').length;
    const latest = filtered.reduce((acc: string | null, r) => {
      if (!r.lastRunAt) return acc;
      return !acc || new Date(r.lastRunAt) > new Date(acc) ? r.lastRunAt : acc;
    }, null);
    return [
      { label: 'Total', value: filtered.length },
      ...(failing > 0 ? [{ label: 'Failing', value: failing, variant: 'danger' as const }] : []),
      ...(disabled > 0 ? [{ label: 'Disabled', value: disabled }] : []),
      { label: 'Last run', value: latest ? formatRelative(latest) : 'Never' },
    ];
  }, [filtered]);

  const prevSchedulerStatuses = useRef<Map<string, string>>(new Map());
  const [recentlyRegistered, setRecentlyRegistered] = useState<Map<string, number>>(new Map());

  const glowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!rules) return;
    const justRegistered = new Map<string, number>();
    let index = 0;
    for (const rule of rules) {
      const prev = prevSchedulerStatuses.current.get(rule.id);
      if (prev === 'pending_registration' && rule.schedulerStatus === 'registered') {
        justRegistered.set(rule.id, index++);
      }
      prevSchedulerStatuses.current.set(rule.id, rule.schedulerStatus ?? '');
    }
    if (justRegistered.size > 0) {
      setRecentlyRegistered(justRegistered);
      if (glowTimerRef.current) clearTimeout(glowTimerRef.current);
      glowTimerRef.current = setTimeout(() => setRecentlyRegistered(new Map()), 2500);
    }
    return () => { if (glowTimerRef.current) clearTimeout(glowTimerRef.current); };
  }, [rules]);

  const isSelecting = selectedIds.size > 0;

  if (error && rules.length === 0) {
    return (
      <PageTransition>
        <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10">
            <AlertTriangle className="h-6 w-6 text-danger" />
          </div>
          <p className="text-sm text-content-secondary">{error}</p>
          <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      </PageTransition>
    );
  }

  if (showEmpty) return <PageTransition><EmptyState /></PageTransition>;

  const handleFilterDegraded = () => {
    router.push('/rules?filter=config_issue');
  };

  return (
    <ValidationWarningsProvider warnings={warnings} totalCount={rules.length}>
    <PageTransition>
      <FeatureCallout
        slug="shadow-mode-rules"
        title="Shadow mode lets you test rules safely before going live."
        actionLabel="Try shadow mode"
        actionHref="/rules?tab=shadow"
        publishedDate="2026-04-27"
      />
      <ScopeBadge />
      <PageHeader
        title="Your rules"
        subtitle={
          repoFilter
            ? `${filtered.length} rule${filtered.length !== 1 ? 's' : ''} in ${getChipLabel(repoFilter)}`
            : `${rules.length} rule${rules.length !== 1 ? 's' : ''} configured${rules.some((r) => r.packId) ? ` · ${rules.filter((r) => r.packId).length} from PR Health` : ''}`
        }
        actions={
          <div className="flex items-center gap-3">
            {maxRules > 0 && (
              <span
                role="status"
                aria-label={`${rulesUsed} of ${maxRules} rules used`}
                className={cn(
                  'text-xs px-2 py-0.5 rounded-full',
                  rulesUsed < Math.ceil(maxRules * 0.6) && 'text-content-tertiary bg-surface-secondary',
                  rulesUsed >= Math.ceil(maxRules * 0.6) && rulesUsed < maxRules && 'text-amber-600 dark:text-amber-400 bg-amber-500/10',
                  rulesUsed >= maxRules && 'text-red-600 dark:text-red-400 bg-red-500/10',
                )}
              >
                {rulesUsed}/{maxRules}
              </span>
            )}
            <Link href="/rules/new">
              <Button disabled={maxRules > 0 && rulesUsed >= maxRules}>
                <Plus className="h-3.5 w-3.5" />
                New Rule
              </Button>
            </Link>
          </div>
        }
      />

      {maxRules > 0 && rulesUsed >= Math.ceil(maxRules * 0.8) && (
        <div className="rounded-lg border border-warning/20 bg-warning/5 px-4 py-3 mb-6">
          <p className="text-sm text-content-secondary">
            You&apos;re using {rulesUsed} of {maxRules} rules on the {billingStatus?.plan ?? 'free'} plan.
            {rulesUsed >= maxRules ? ' You’ve reached your limit.' : ' Some checks may be limited.'}
          </p>
          <Link href="/settings?tab=billing" className="text-xs text-accent mt-1 inline-block">
            Upgrade plan
          </Link>
        </div>
      )}

      <div className="mb-6">
        <ConfigDegradationBanner onFilter={handleFilterDegraded} />
      </div>

      {showIntro && (
        <div className="rounded-xl border border-edge bg-surface-secondary/30 px-5 py-4 mb-6 flex items-start justify-between">
          <div>
            <p className="text-sm font-medium text-content-primary">Welcome to your team&apos;s rules</p>
            <p className="text-xs text-content-tertiary mt-1">
              Your team has {filtered.length} active rule{filtered.length !== 1 ? 's' : ''} protecting {repoCount} repo{repoCount !== 1 ? 's' : ''}.
              Browse them to understand your automation setup, or create your first rule.
            </p>
          </div>
          <button
            type="button"
            onClick={() => { safeLocalStorage.setItem('tinyops:tools-intro-seen', '1'); setShowIntro(false); }}
            className="text-content-tertiary hover:text-content-secondary shrink-0 ml-4"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {role === 'member' && !dismissedMigrationBanner && rules.some((r) => r.createdBy === currentUserId && r.mode === 'live') && (
        <div className="rounded-xl border border-accent/15 bg-accent/[0.03] p-4 mb-6 flex items-start justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/10 shrink-0">
              <Shield className="h-4 w-4 text-accent" />
            </div>
            <div>
              <p className="text-sm font-medium text-content-primary">Your rules are now protected</p>
              <p className="text-xs text-content-tertiary mt-0.5">
                Live rules now require admin approval to modify. Your active rules continue running normally.
                To make changes, ask an admin or duplicate the rule into shadow mode to iterate.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { setDismissedMigrationBanner(true); safeLocalStorage.setItem('tinyops_rules_migration_v1', '1'); }}
            className="text-content-tertiary hover:text-content-secondary shrink-0 ml-4"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {stats.length > 0 && !loading && <StatBar stats={stats} className="mb-6" />}

      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-content-tertiary" />
        <input
          type="text"
          placeholder="Search rules..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full h-9 pl-10 pr-4 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-6">
        <div className="flex items-center gap-1.5">
          <span className="text-2xs text-content-tertiary font-medium uppercase tracking-wider mr-1">Mode</span>
          {(['all', 'live', 'shadow', 'disabled'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setModeFilter(mode)}
              className={cn(
                'px-2.5 py-1 rounded-full text-xs font-medium border transition-all duration-150',
                modeFilter === mode
                  ? 'bg-accent/10 text-accent border-accent/20'
                  : 'bg-surface-secondary text-content-secondary border-edge hover:bg-surface-tertiary',
              )}
            >
              {mode === 'all' ? 'All' : mode.charAt(0).toUpperCase() + mode.slice(1)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-2xs text-content-tertiary font-medium uppercase tracking-wider mr-1">Trigger</span>
          {(['all', 'poll', 'webhook', 'schedule'] as const).map((trigger) => (
            <button
              key={trigger}
              type="button"
              onClick={() => setTriggerFilter(trigger)}
              className={cn(
                'px-2.5 py-1 rounded-full text-xs font-medium border transition-all duration-150',
                triggerFilter === trigger
                  ? 'bg-accent/10 text-accent border-accent/20'
                  : 'bg-surface-secondary text-content-secondary border-edge hover:bg-surface-tertiary',
              )}
            >
              {trigger === 'all' ? 'All' : trigger.charAt(0).toUpperCase() + trigger.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {repoGroups.length >= 2 && (
        <div className="relative mb-4">
          {showLeftFade && (
            <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-8 bg-gradient-to-r from-surface-primary to-transparent z-10" />
          )}
          {showRightFade && (
            <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-surface-primary to-transparent z-10" />
          )}
          <motion.div
            ref={chipBarRef}
            role="radiogroup"
            aria-label="Filter by repository"
            className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-1"
            onKeyDown={handleChipKeyDown}
            initial="initial"
            animate="animate"
            variants={{ animate: { transition: { staggerChildren: 0.04 } } }}
          >
            <motion.button
              role="radio"
              aria-checked={repoFilter === null}
              tabIndex={repoFilter === null ? 0 : -1}
              onClick={() => updateRepoFilter(null)}
              whileTap={{ scale: 0.97 }}
              variants={{ initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0, transition: { duration: 0.3, ease: [0.25, 0.46, 0.45, 0.94] } } }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium border transition-all duration-150 shrink-0',
                !repoFilter
                  ? 'bg-accent/10 text-accent border-accent/20'
                  : 'bg-surface-secondary text-content-secondary border-edge hover:bg-surface-tertiary',
              )}
            >
              All
              <span className="text-2xs text-content-tertiary">{rules.length}</span>
            </motion.button>
            {repoGroups.map(({ repo, count }) => (
              <motion.button
                key={repo}
                role="radio"
                aria-checked={repoFilter === repo}
                tabIndex={repoFilter === repo ? 0 : -1}
                onClick={() => updateRepoFilter(repoFilter === repo ? null : repo)}
                whileTap={{ scale: 0.97 }}
                variants={{ initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0, transition: { duration: 0.3, ease: [0.25, 0.46, 0.45, 0.94] } } }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium border transition-all duration-150 shrink-0',
                  repoFilter === repo
                    ? 'bg-accent/10 text-accent border-accent/20'
                    : 'bg-surface-secondary text-content-secondary border-edge hover:bg-surface-tertiary',
                )}
              >
                <FolderGit2 className="h-3 w-3 shrink-0" />
                <span className="font-mono">{getChipLabel(repo)}</span>
                <span className="text-2xs text-content-tertiary">{count}</span>
                {repoFilter === repo && (
                  <X className="h-2.5 w-2.5 shrink-0 opacity-60" />
                )}
              </motion.button>
            ))}
          </motion.div>
        </div>
      )}

      <div className={cn('rounded-xl border border-edge', isSelecting && 'pb-20')} role="table" aria-label="Rules list">
        <div className="grid grid-cols-[minmax(200px,1fr)_100px_80px_44px] md:grid-cols-[minmax(200px,1fr)_100px_80px_100px_60px_44px] gap-x-4 px-5 py-3 text-2xs font-medium uppercase tracking-wider text-content-tertiary border-b border-edge bg-surface-secondary/50 rounded-t-xl" role="row">
          <button type="button" onClick={() => updateSort('name')} className="flex items-center gap-1 hover:text-content-secondary transition-colors text-left" role="columnheader" aria-sort={sortKey === 'name' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
            Name
            {sortKey === 'name' && (sortDir === 'asc' ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
          </button>
          <span className="text-center" role="columnheader">Trigger</span>
          <button type="button" onClick={() => updateSort('lastStatus')} className="flex items-center justify-center gap-1 hover:text-content-secondary transition-colors" role="columnheader" aria-sort={sortKey === 'lastStatus' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
            Status
            {sortKey === 'lastStatus' && (sortDir === 'asc' ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
          </button>
          <button type="button" onClick={() => updateSort('lastRunAt')} className="hidden md:flex items-center justify-center gap-1 hover:text-content-secondary transition-colors" role="columnheader" aria-sort={sortKey === 'lastRunAt' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
            Last run
            {sortKey === 'lastRunAt' && (sortDir === 'asc' ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
          </button>
          <button type="button" onClick={() => updateSort('runCount')} className="hidden md:flex items-center justify-center gap-1 hover:text-content-secondary transition-colors" role="columnheader" aria-sort={sortKey === 'runCount' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
            Runs
            {sortKey === 'runCount' && (sortDir === 'asc' ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
          </button>
          <span role="columnheader" />
        </div>

        {deliveriesFailed && (
          <div className="flex items-center gap-2 px-5 py-2 text-xs text-warning bg-warning/5 border-b border-edge">
            <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
            <span className="text-content-secondary">Couldn&apos;t load webhook delivery data</span>
            <button
              className="text-accent hover:underline ml-auto"
              onClick={() => {
                const webhookIds = rules
                  .filter((r) => r.triggerType === 'webhook' && r.triggerConfig?.source === 'generic')
                  .map((r) => r.id);
                if (webhookIds.length > 0) fetchDeliveries(webhookIds);
              }}
            >
              Retry
            </button>
          </div>
        )}

        {loading && (
          <div className="space-y-1" role="rowgroup">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="grid grid-cols-[minmax(200px,1fr)_100px_80px_44px] md:grid-cols-[minmax(200px,1fr)_100px_80px_100px_60px_44px] gap-x-4 items-center px-5 py-3.5 border-b border-edge" role="row">
                <div className="h-4 w-48 bg-surface-tertiary rounded animate-pulse" role="cell" />
                <div className="h-4 w-16 bg-surface-tertiary rounded animate-pulse mx-auto" role="cell" />
                <div className="h-4 w-12 bg-surface-tertiary rounded animate-pulse mx-auto" role="cell" />
                <div className="h-4 w-14 bg-surface-tertiary rounded animate-pulse mx-auto hidden md:block" role="cell" />
                <div className="h-4 w-8 bg-surface-tertiary rounded animate-pulse mx-auto hidden md:block" role="cell" />
                <div className="h-4 w-6 bg-surface-tertiary rounded animate-pulse mx-auto" role="cell" />
              </div>
            ))}
          </div>
        )}

        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {!deliveriesLoading && !deliveriesFailed && 'Webhook delivery data loaded'}
        </div>

        <div role="rowgroup" aria-busy={loading || deliveriesLoading} aria-label={`Rules list, ${sorted.length} rules`}>
          <AnimatePresence mode="popLayout">
            {paginatedRules.map((rule, index) => {
              const TriggerIcon = triggerIcons[rule.triggerType as keyof typeof triggerIcons];
              const isSelected = selectedIds.has(rule.id);
              const member = rule.createdBy ? members.get(rule.createdBy) : undefined;
              return (
                <motion.div
                  key={rule.id}
                  role="row"
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={recentlyRegistered.has(rule.id)
                    ? { opacity: 1, y: 0, outlineColor: ['rgba(var(--success-rgb), 0.4)', 'rgba(var(--success-rgb), 0)'] }
                    : { opacity: 1, y: 0 }
                  }
                  exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
                  transition={recentlyRegistered.has(rule.id)
                    ? { duration: 2, ease: 'easeOut', delay: (recentlyRegistered.get(rule.id) ?? 0) * 0.08 }
                    : { delay: index * 0.03, duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }
                  }
                  style={recentlyRegistered.has(rule.id) ? { outline: '1px solid transparent', outlineOffset: '-1px', borderRadius: 'inherit' } : {}}
                  className="motion-reduce:!outline-none"
                >
                  <div
                    className={cn(
                      'grid grid-cols-[minmax(200px,1fr)_100px_80px_44px] md:grid-cols-[minmax(200px,1fr)_100px_80px_100px_60px_44px] gap-x-4 items-center px-5 py-3.5 border-b border-edge last:border-0',
                      'hover:bg-surface-secondary/50 transition-colors duration-150 group',
                      rule.mode === 'disabled' && !rule.disabledByDowngrade && 'opacity-50',
                      rule.disabledByDowngrade && 'opacity-70 bg-warning/[0.02]',
                      isSelected && 'bg-accent/[0.03]',
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0" role="cell">
                      <button
                        type="button"
                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggleSelection(rule.id); }}
                        className="shrink-0 text-content-tertiary hover:text-content-secondary transition-colors"
                        aria-label={isSelected ? `Deselect ${rule.name}` : `Select ${rule.name}`}
                      >
                        {isSelected
                          ? <CheckSquare className="h-4 w-4 text-accent" />
                          : <Square className="h-4 w-4 opacity-0 group-hover:opacity-100 transition-opacity" />
                        }
                      </button>
                      <div className={cn(
                        'h-2 w-2 rounded-full shrink-0',
                        rule.mode === 'live' ? 'bg-accent' : rule.mode === 'shadow' ? 'bg-purple-400' : 'bg-content-tertiary',
                      )} />
                      <Link
                        href={`/rules/${rule.id}`}
                        className="text-sm font-medium text-content-primary group-hover:text-accent transition-colors truncate"
                      >
                        {rule.name}
                      </Link>
                      {member && (
                        <Avatar size="xs" name={member.name} email={member.email} avatarUrl={member.avatarUrl} />
                      )}
                      <RepoBadge rule={rule} onFilter={updateRepoFilter} getLabel={getChipLabel} />
                      {rule.mode === 'shadow' && (
                        <Tooltip content="Runs the rule without executing actions. Used for safe testing before going live.">
                          <span><Badge variant="shadow">Watch</Badge></span>
                        </Tooltip>
                      )}
                      {rule.disabledByDowngrade && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-warning/10 px-2 py-0.5 text-2xs font-medium text-warning">
                          <PauseCircle className="h-3 w-3" />
                          Paused (plan limit)
                        </span>
                      )}
                      {!!rule.scheduleGuard && (
                        <Tooltip content={`Time constraint: ${describeScheduleGuard(rule.scheduleGuard as Record<string, unknown>)}. Configured in Schedules.`}>
                          <span>
                            <Badge variant="accent" className="gap-1">
                              <Clock className="h-3 w-3" />
                              {getScheduleLabel(rule.scheduleGuard as Record<string, unknown>)}
                            </Badge>
                          </span>
                        </Tooltip>
                      )}
                      {rule.triggerType !== 'webhook' && rule.schedulerStatus === 'registration_failed' && !rule.disabledByDowngrade && (
                        <Tooltip content="Retrying automatically — usually resolves within 5 minutes">
                          <button type="button" className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-2xs font-medium text-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50">
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-400 motion-safe:animate-pulse" />
                            Retrying
                          </button>
                        </Tooltip>
                      )}
                      {rule.triggerType !== 'webhook' && rule.schedulerStatus === 'permanently_failed' && !rule.disabledByDowngrade && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-2xs font-medium text-red-400">
                          Activation failed
                          <button
                            type="button"
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); apiClient.retryRuleRegistration(rule.id).then(() => fetchRules()).catch(() => toast.error('Retry failed')); }}
                            className="ml-1 underline hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400/50 rounded"
                          >
                            Retry
                          </button>
                        </span>
                      )}
                      {rule.triggerType !== 'webhook' && rule.schedulerStatus === 'pending_registration' && !rule.disabledByDowngrade && (
                        <span role="status" aria-label={`Rule ${rule.name} is being activated`}>
                          <Badge variant="warning" className="gap-1 text-2xs">
                            <StatusPulse status="warning" size="sm" />
                            Activating
                          </Badge>
                        </span>
                      )}
                      {rule.packId && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-2xs text-accent font-medium shrink-0">
                          <ShieldCheck className="h-2.5 w-2.5" />
                          PR Health
                        </span>
                      )}
                      {rule.source === 'mcp' && (
                        <Tooltip content="Created via MCP (AI agent)">
                          <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/10 px-2 py-0.5 text-2xs text-purple-400 font-medium shrink-0">
                            <Zap className="h-2.5 w-2.5" />
                            MCP
                          </span>
                        </Tooltip>
                      )}
                      <RuleConfigStatus ruleId={rule.id} />
                    </div>

                    <div className="flex justify-center items-center gap-1.5" role="cell">
                      <Badge variant={triggerColors[rule.triggerType as keyof typeof triggerColors]}>
                        <TriggerIcon className="h-3 w-3 mr-1" />
                        {rule.triggerType}
                      </Badge>
                      {rule.triggerType === 'webhook' && rule.triggerConfig?.source === 'generic' && (() => {
                        if (deliveriesLoading && rule.lastWebhookReceivedAt === undefined) {
                          return <Skeleton className="h-2 w-2 rounded-full" />;
                        }
                        if (deliveriesFailed && rule.lastWebhookReceivedAt === undefined) {
                          return (
                            <span
                              className="h-2 w-2 rounded-full border border-dashed border-content-tertiary/40 shrink-0"
                              title="Delivery data unavailable"
                            />
                          );
                        }
                        const lastReceived = rule.lastWebhookReceivedAt;
                        if (lastReceived === null) {
                          return <span className="h-2 w-2 rounded-full border border-content-tertiary/40 shrink-0" title="No webhooks received" />;
                        }
                        if (!lastReceived) return null;
                        const ago = Date.now() - new Date(lastReceived).getTime();
                        const color = ago < 3_600_000 ? 'bg-success' : ago < 86_400_000 ? 'bg-warning' : 'bg-content-tertiary/40';
                        return <span className={cn('h-2 w-2 rounded-full shrink-0', color)} title={`Last: ${formatRelative(lastReceived)}`} />;
                      })()}
                    </div>

                    <div className="flex justify-center" role="cell">
                      {rule.lastStatus ? (
                        <Link
                          href={`/logs?ruleId=${rule.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="flex justify-center"
                        >
                          <Badge variant={statusColors[rule.lastStatus as keyof typeof statusColors]}>
                            {rule.lastStatus}
                          </Badge>
                        </Link>
                      ) : (
                        <span className="text-2xs text-content-tertiary">—</span>
                      )}
                    </div>

                    <span className="text-xs text-content-tertiary whitespace-nowrap text-center hidden md:block" role="cell">{rule.lastRunAt ? formatRelative(rule.lastRunAt) : 'Never'}</span>
                    <span className="text-xs text-content-tertiary font-mono text-center hidden md:block" role="cell">{rule.runCount}</span>

                    <div role="cell">
                      <RuleDropdown
                        rule={rule}
                        onToggle={() => handleToggle(rule.id)}
                        onDelete={() => setDeleteTarget(rule)}
                        canToggle={canToggleRule(rule.createdBy, rule.mode)}
                        canDelete={canDeleteRules}
                      />
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>

        {sorted.length === 0 && !loading && rules.length > 0 && (
          <motion.div
            initial={prefersReducedMotion ? {} : { opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
            className="flex flex-col items-center py-16"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-tertiary mb-4">
              <Search className="h-5 w-5 text-content-tertiary" />
            </div>
            <p className="text-sm font-medium text-content-secondary mb-1">
              No rules match your filters
            </p>
            <p className="text-xs text-content-tertiary text-center max-w-xs mb-6">
              {repoFilter && search
                ? `No rules in ${getChipLabel(repoFilter)} matching "${search}".`
                : repoFilter
                  ? `No rules target ${getChipLabel(repoFilter)} yet.`
                  : `No rules matching "${search}". Try a different term or check spelling.`}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (repoFilter) updateRepoFilter(null);
                  if (search) setSearch('');
                }}
              >
                <X className="h-3.5 w-3.5" />
                Clear {repoFilter && search ? 'filters' : repoFilter ? 'repo filter' : 'search'}
              </Button>
            </div>
          </motion.div>
        )}
      </div>

      {totalRulesPages > 1 && (
        <div className="flex items-center justify-between mt-4 px-1">
          <span className="text-xs text-content-tertiary">
            Page {rulesPage} of {totalRulesPages} ({sorted.length} rule{sorted.length !== 1 ? 's' : ''})
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={rulesPage <= 1}
              onClick={() => setRulesPage((p) => p - 1)}
            >
              Previous
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={rulesPage >= totalRulesPages}
              onClick={() => setRulesPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      <AnimatePresence>
        {isSelecting && (
          <motion.div
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 20, opacity: 0 }}
            transition={{ type: 'spring', damping: 25, stiffness: 400 }}
            aria-live="assertive"
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 rounded-xl border border-edge bg-surface-secondary px-5 py-3 shadow-lg"
          >
            <span className="text-sm text-content-secondary">{selectedIds.size} selected</span>
            {canSetRulesLive ? (
              <>
                <Button size="sm" onClick={() => handleBulkSetMode('live')}>Enable</Button>
                <Button variant="secondary" size="sm" onClick={() => handleBulkSetMode('shadow')}>Shadow</Button>
                <Button variant="secondary" size="sm" onClick={() => handleBulkSetMode('disabled')}>Disable</Button>
              </>
            ) : (
              <span role="status" className="text-xs text-content-tertiary px-3 py-1.5 rounded-lg bg-surface-tertiary/50">
                Bulk state changes require admin access
              </span>
            )}
            {canDeleteRules && (
              <Button variant="danger" size="sm" onClick={() => {
                const targets = rules.filter((r) => selectedIds.has(r.id));
                setBulkDeleteTarget(targets);
              }}>
                Delete
              </Button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="ml-1 text-content-tertiary hover:text-content-secondary transition-colors"
              aria-label="Clear selection"
            >
              <X className="h-4 w-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {bulkDeleteTarget && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setBulkDeleteTarget(null)}
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
            className="w-full max-w-md rounded-xl border border-edge bg-surface-secondary p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-content-primary mb-2">Delete {bulkDeleteTarget.length} rule{bulkDeleteTarget.length !== 1 ? 's' : ''}?</h3>
            <p className="text-xs text-content-tertiary mb-3">This will permanently delete these rules and all their execution history:</p>
            <ul className="text-xs text-content-secondary space-y-1 mb-6 max-h-40 overflow-y-auto">
              {bulkDeleteTarget.map((r) => (
                <li key={r.id} className="flex items-center gap-2">
                  <span className="h-1 w-1 rounded-full bg-danger shrink-0" />
                  {r.name}
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setBulkDeleteTarget(null)}>Cancel</Button>
              <Button variant="danger" size="sm" onClick={handleBulkDelete}>
                <Trash2 className="h-3.5 w-3.5" /> Delete all
              </Button>
            </div>
          </motion.div>
        </motion.div>
      )}

      {deleteTarget && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setDeleteTarget(null)}
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
            className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-content-primary mb-2">Delete rule?</h3>
            <p className="text-xs text-content-tertiary mb-6">
              This will permanently delete &ldquo;{deleteTarget.name}&rdquo; and all its execution history.
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>Cancel</Button>
              <Button variant="danger" size="sm" onClick={handleDelete}>
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </Button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </PageTransition>
    </ValidationWarningsProvider>
  );
}
