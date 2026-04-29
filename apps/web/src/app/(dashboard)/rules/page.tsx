'use client';

import { Suspense, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { apiClient } from '@/lib/api-client';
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
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  Eye,
  FolderGit2,
  X,
  AlertTriangle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar } from '@/components/ui/avatar';
import { PageTransition } from '@/components/ui/motion';
import { usePermissions } from '@/hooks/use-permissions';
import { cn } from '@/lib/utils';
import { formatErrorForUser } from '@/lib/format-error';
import { showErrorToast } from '@/lib/error-toast';

import { describeScheduleGuard, getScheduleLabel } from '@/lib/schedule-utils';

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
  triggerConfig: Record<string, unknown>;
  mode: string;
  lastStatus: string | null;
  lastRunAt: string | null;
  runCount: number;
  packId: string | null;
  lastWebhookReceivedAt?: string | null;
  conditionRepo: string | null;
  actionRepo: string | null;
  scheduleGuard: unknown;
  createdBy: string | null;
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

function formatTimeAgo(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  const diff = Date.now() - new Date(dateStr).getTime();
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function EmptyState() {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96 }}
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
        Create your first rule to get started.
      </p>
      <Link href="/rules/new">
        <Button size="lg">
          <Plus className="h-4 w-4" />
          Create your first rule
        </Button>
      </Link>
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
            {canToggle && (
              <button
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); onToggle(); }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:bg-surface-tertiary transition-colors"
              >
                {rule.mode !== 'disabled' ? <ToggleLeft className="h-3.5 w-3.5" /> : <ToggleRight className="h-3.5 w-3.5" />}
                {rule.mode !== 'disabled' ? 'Disable' : 'Enable'}
              </button>
            )}
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); router.push(`/rules/${rule.id}?test=true`); }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:bg-surface-tertiary transition-colors"
            >
              <Play className="h-3.5 w-3.5" /> Test run
            </button>
            {canDelete && (
              <>
                <div className="my-1 border-t border-edge" />
                <button
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); onDelete(); }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-danger hover:bg-danger/5 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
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
  const { canToggleRules, canDeleteRules } = usePermissions();
  const [search, setSearch] = useState('');
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RuleRow | null>(null);
  const [repoFilter, setRepoFilter] = useState<string | null>(searchParams.get('repo'));
  const chipBarRef = useRef<HTMLDivElement>(null);
  const [showRightFade, setShowRightFade] = useState(false);
  const [showLeftFade, setShowLeftFade] = useState(false);

  const updateRepoFilter = useCallback((repo: string | null) => {
    setRepoFilter(repo);
    const params = new URLSearchParams(window.location.search);
    if (repo) {
      params.set('repo', repo);
    } else {
      params.delete('repo');
    }
    const newUrl = params.toString() ? `?${params}` : window.location.pathname;
    window.history.replaceState({}, '', newUrl);
  }, []);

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

  const fetchRules = () => {
    apiClient.getRules()
      .then((res) => {
        const mapped = (res.data ?? []).map((r) => ({
          id: r.id,
          name: r.name,
          triggerType: (r as unknown as { triggerType: string }).triggerType,
          triggerConfig: (r as unknown as { triggerConfig: Record<string, unknown> }).triggerConfig ?? {},
          mode: (r as unknown as { mode: string }).mode ?? 'live',
          lastStatus: (r as unknown as { lastStatus: string | null }).lastStatus ?? null,
          lastRunAt: (r as unknown as { lastRunAt: string | null }).lastRunAt ?? null,
          runCount: (r as unknown as { runCount: number }).runCount ?? 0,
          packId: (r as unknown as { packId: string | null }).packId ?? null,
          conditionRepo: ((r as unknown as { conditionConfig: { repo?: string } | null }).conditionConfig?.repo) ?? null,
          actionRepo: ((r as unknown as { actionConfig: { repo?: string } }).actionConfig?.repo) ?? null,
          scheduleGuard: (r as unknown as { scheduleGuard: unknown }).scheduleGuard ?? null,
          createdBy: (r as unknown as { createdBy: string | null }).createdBy ?? null,
        }));
        setRules(mapped);

        const webhookRules = mapped.filter((r) => r.triggerType === 'webhook' && r.triggerConfig?.source === 'generic');
        if (webhookRules.length > 0) {
          Promise.all(
            webhookRules.map((r) =>
              apiClient.getRuleLastDelivery(r.id)
                .then((res) => ({ id: r.id, lastReceivedAt: res.lastReceivedAt }))
                .catch(() => ({ id: r.id, lastReceivedAt: null }))
            ),
          ).then((results) => {
            setRules((prev) =>
              prev.map((r) => {
                const match = results.find((res) => res.id === r.id);
                return match ? { ...r, lastWebhookReceivedAt: match.lastReceivedAt } : r;
              }),
            );
          });
        }
      })
      .catch((e) => { setRules([]); setError(formatErrorForUser(e)); })
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchRules(); }, []);

  const handleToggle = async (ruleId: string) => {
    const current = rules.find((r) => r.id === ruleId);
    const newMode = current?.mode === 'disabled' ? 'live' : 'disabled';
    setRules((prev) => prev.map((r) => r.id === ruleId ? { ...r, mode: newMode } : r));
    try { await apiClient.toggleRule(ruleId); } catch { fetchRules(); }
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

  const filtered = rules.filter((r) => {
    const q = search.toLowerCase();
    const repo = getRuleRepo(r) ?? '';
    const matchesSearch = r.name.toLowerCase().includes(q) || repo.toLowerCase().includes(q);
    const matchesRepo = !repoFilter || repo === repoFilter;
    return matchesSearch && matchesRepo;
  });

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

  return (
    <PageTransition>
      <div className="flex items-center justify-between mb-8">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Your rules</h2>
          <p className="text-sm text-content-tertiary mt-1 min-h-[20px]">
            {repoFilter
              ? `${filtered.length} rule${filtered.length !== 1 ? 's' : ''} in ${getChipLabel(repoFilter)}`
              : `${rules.length} rule${rules.length !== 1 ? 's' : ''} configured`}
            {rules.some((r) => r.packId) && (
              <span className="text-content-tertiary"> · {rules.filter((r) => r.packId).length} from PR Health</span>
            )}
          </p>
        </div>
        <Link href="/rules/new">
          <Button>
            <Plus className="h-3.5 w-3.5" />
            New Rule
          </Button>
        </Link>
      </div>

      <div className="relative mb-6">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-content-tertiary" />
        <input
          type="text"
          placeholder="Search rules..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full h-9 pl-10 pr-4 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
        />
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

      <div className="rounded-xl border border-edge">
        <div className="grid grid-cols-[1fr_100px_80px_80px_50px_40px] gap-x-4 px-5 py-3 text-2xs font-medium uppercase tracking-wider text-content-tertiary border-b border-edge bg-surface-secondary/50 rounded-t-xl">
          <span>Name</span>
          <span className="text-center">Trigger</span>
          <span className="text-center">Status</span>
          <span className="text-center">Last run</span>
          <span className="text-center">Runs</span>
          <span />
        </div>

        {loading && (
          <div className="space-y-1">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="grid grid-cols-[1fr_100px_80px_80px_50px_40px] gap-x-4 items-center px-5 py-3.5 border-b border-edge">
                <div className="h-4 w-48 bg-surface-tertiary rounded animate-pulse" />
                <div className="h-4 w-16 bg-surface-tertiary rounded animate-pulse mx-auto" />
                <div className="h-4 w-12 bg-surface-tertiary rounded animate-pulse mx-auto" />
                <div className="h-4 w-14 bg-surface-tertiary rounded animate-pulse mx-auto" />
                <div className="h-4 w-8 bg-surface-tertiary rounded animate-pulse mx-auto" />
                <div className="h-4 w-6 bg-surface-tertiary rounded animate-pulse mx-auto" />
              </div>
            ))}
          </div>
        )}

        <div role="list" aria-label={`Rules list, ${filtered.length} rules`}>
          <AnimatePresence mode="popLayout">
            {filtered.map((rule, index) => {
              const TriggerIcon = triggerIcons[rule.triggerType as keyof typeof triggerIcons];
              return (
                <motion.div
                  key={rule.id}
                  role="listitem"
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
                  transition={{ delay: index * 0.03, duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
                >
                  <Link
                    href={`/rules/${rule.id}`}
                    className={cn(
                      'grid grid-cols-[1fr_100px_80px_80px_50px_40px] gap-x-4 items-center px-5 py-3.5 border-b border-edge last:border-0',
                      'hover:bg-surface-secondary/50 transition-colors duration-150 group',
                      rule.mode === 'disabled' && 'opacity-50',
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={cn(
                        'h-2 w-2 rounded-full shrink-0',
                        rule.mode === 'live' ? 'bg-accent' : rule.mode === 'shadow' ? 'bg-purple-400' : 'bg-content-tertiary',
                      )} />
                      <span className="text-sm font-medium text-content-primary group-hover:text-accent transition-colors truncate">
                        {rule.name}
                      </span>
                      {rule.createdBy && (
                        <Avatar size="xs" name="?" className="opacity-40" />
                      )}
                      <RepoBadge rule={rule} onFilter={updateRepoFilter} getLabel={getChipLabel} />
                      {rule.mode === 'shadow' && (
                        <Badge variant="shadow">Watch</Badge>
                      )}
                      {!!rule.scheduleGuard && (
                        <span title={describeScheduleGuard(rule.scheduleGuard as Record<string, unknown>)}>
                          <Badge variant="accent" className="gap-1">
                            <Clock className="h-3 w-3" />
                            {getScheduleLabel(rule.scheduleGuard as Record<string, unknown>)}
                          </Badge>
                        </span>
                      )}
                      {rule.packId && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-2xs text-accent font-medium shrink-0">
                          <ShieldCheck className="h-2.5 w-2.5" />
                          PR Health
                        </span>
                      )}
                    </div>

                    <div className="flex justify-center items-center gap-1.5">
                      <Badge variant={triggerColors[rule.triggerType as keyof typeof triggerColors]}>
                        <TriggerIcon className="h-3 w-3 mr-1" />
                        {rule.triggerType}
                      </Badge>
                      {rule.triggerType === 'webhook' && rule.triggerConfig?.source === 'generic' && (() => {
                        const lastReceived = rule.lastWebhookReceivedAt;
                        if (!lastReceived) return <span className="h-2 w-2 rounded-full bg-content-tertiary/40 shrink-0" title="No webhooks received" />;
                        const ago = Date.now() - new Date(lastReceived).getTime();
                        const color = ago < 3_600_000 ? 'bg-success' : ago < 86_400_000 ? 'bg-warning' : 'bg-content-tertiary/40';
                        return <span className={cn('h-2 w-2 rounded-full shrink-0', color)} title={`Last: ${formatTimeAgo(lastReceived)}`} />;
                      })()}
                    </div>

                    <div className="flex justify-center">
                      {rule.lastStatus ? (
                        <Badge variant={statusColors[rule.lastStatus as keyof typeof statusColors]}>
                          {rule.lastStatus}
                        </Badge>
                      ) : (
                        <span className="text-2xs text-content-tertiary">—</span>
                      )}
                    </div>

                    <span className="text-xs text-content-tertiary whitespace-nowrap text-center">{formatTimeAgo(rule.lastRunAt)}</span>
                    <span className="text-xs text-content-tertiary font-mono text-center">{rule.runCount}</span>

                    <RuleDropdown
                      rule={rule}
                      onToggle={() => handleToggle(rule.id)}
                      onDelete={() => setDeleteTarget(rule)}
                      canToggle={canToggleRules}
                      canDelete={canDeleteRules}
                    />
                  </Link>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>

        {filtered.length === 0 && !loading && rules.length > 0 && (
          <div className="flex flex-col items-center py-12 text-content-tertiary">
            <p className="text-sm">
              {repoFilter
                ? `No rules targeting ${getChipLabel(repoFilter)}`
                : `No rules matching “${search}”`}
            </p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (repoFilter) updateRepoFilter(null);
                if (search) setSearch('');
              }}
              className="mt-2"
            >
              Clear {repoFilter && search ? 'filters' : repoFilter ? 'repo filter' : 'search'}
            </Button>
          </div>
        )}
      </div>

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
  );
}
