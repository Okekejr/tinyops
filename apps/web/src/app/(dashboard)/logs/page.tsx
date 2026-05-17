'use client';

import { Suspense, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';
import { formatErrorForUser } from '@/lib/format-error';
import { useRepoContext } from '@/contexts/repo-context';
import { ScopeBadge } from '@/components/dashboard/scope-badge';
import { sanitizeExecutionError } from '@/lib/sanitize-execution-error';
import { usePoll } from '@/hooks/use-poll';
import { useRulesData } from '@/hooks/use-rules-data';
import { Pagination } from '@/components/ui/pagination';
import { StaleDataBanner } from '@/components/ui/stale-indicator';
import { StatBar } from '@/components/ui/stat-bar';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import {
  CheckCircle2,
  XCircle,
  MinusCircle,
  AlertTriangle,
  Loader2,
  ChevronDown,
  Download,
  RefreshCw,
  Filter,
  Eye,
  Clock,
  FlaskConical,
  Search,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { cn } from '@/lib/utils';
import { hasTypeMismatch, hasUnresolvedVars } from '@/lib/type-guards';

const statusMeta = {
  success: { icon: CheckCircle2, color: 'text-success', badge: 'success' as const, bg: 'bg-success/5' },
  failure: { icon: XCircle, color: 'text-danger', badge: 'danger' as const, bg: 'bg-danger/5' },
  skipped: { icon: MinusCircle, color: 'text-content-tertiary', badge: 'default' as const, bg: 'bg-surface-tertiary/50' },
  timeout: { icon: AlertTriangle, color: 'text-warning', badge: 'warning' as const, bg: 'bg-warning/5' },
  running: { icon: Loader2, color: 'text-accent', badge: 'accent' as const, bg: 'bg-accent/5' },
};

interface LogEntry {
  id: string;
  ruleId: string;
  ruleName: string;
  status: string;
  mode: string;
  durationMs: number;
  startedAt: string;
  triggerData: unknown;
  conditionResult: { passed: boolean; actualValue: unknown } | null;
  conditionData: unknown;
  actionResult: unknown;
  error: string | null;
}

function formatTime(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatDuration(ms: number) {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function isMockExecution(log: LogEntry): boolean {
  if (!log.actionResult || typeof log.actionResult !== 'object') return false;
  const result = log.actionResult as Record<string, unknown>;
  if (result.data && typeof result.data === 'object' && (result.data as Record<string, unknown>).mock === true) return true;
  return false;
}

function ExpandedDetail({ log }: { log: LogEntry }) {
  return (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
      className="overflow-hidden"
    >
      {isMockExecution(log) && (
        <div className="mx-5 mb-4 mt-2 rounded-lg bg-warning/10 border border-warning/30 p-4 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-warning">Simulated Execution</p>
            <p className="text-xs text-content-secondary mt-1">
              This action was simulated — no message was sent, no issue was created, and no external change was made.
              The integration was not properly connected when this rule fired. This has been fixed and future executions will work normally.
            </p>
          </div>
        </div>
      )}
      <div className="px-5 pb-4 pt-1 grid grid-cols-2 gap-4">
        <div className="rounded-lg bg-surface-primary p-3 border border-edge min-w-0">
          <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-2">Trigger Data</p>
          {log.triggerData != null ? (
            <pre className="text-xs font-mono text-content-secondary leading-relaxed overflow-auto max-h-64 whitespace-pre-wrap break-all">
              {JSON.stringify(log.triggerData, null, 2)}
            </pre>
          ) : (
            <p className="text-xs text-content-tertiary">No trigger data</p>
          )}
        </div>
        <div className="rounded-lg bg-surface-primary p-3 border border-edge min-w-0">
          <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-2">Condition Result</p>
          {log.conditionResult ? (
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Badge variant={log.conditionResult.passed ? 'success' : 'default'}>
                  {log.conditionResult.passed ? 'Passed' : 'Failed'}
                </Badge>
              </div>
              {log.conditionResult.actualValue != null && (
                <pre className="text-xs text-content-secondary font-mono leading-relaxed overflow-auto max-h-64 whitespace-pre-wrap break-all">
                  {JSON.stringify(log.conditionResult.actualValue, null, 2)}
                </pre>
              )}
            </div>
          ) : (
            <p className="text-xs text-content-tertiary">No condition evaluated</p>
          )}
        </div>
        {hasTypeMismatch(log.conditionData) && (
          <div className="rounded-lg bg-warning/5 p-3 border border-warning/20 col-span-2 min-w-0">
            <p className="text-2xs text-warning uppercase tracking-wider mb-2">Type Mismatch</p>
            <p className="text-xs text-warning/80">{log.conditionData.typeMismatch.message}</p>
            <p className="text-2xs text-content-tertiary mt-1">
              Check that your condition uses a numeric field, or change the operator to &quot;contains&quot; for text comparisons.
            </p>
          </div>
        )}
        {log.actionResult != null && (
          <div className="rounded-lg bg-surface-primary p-3 border border-edge col-span-2 min-w-0">
            <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-2">Action Result</p>
            <pre className="text-xs font-mono text-content-secondary leading-relaxed overflow-auto max-h-80 whitespace-pre-wrap break-all">
              {JSON.stringify(log.actionResult, null, 2)}
            </pre>
          </div>
        )}
        {hasUnresolvedVars(log.actionResult) && (
          <div className="rounded-lg bg-warning/5 p-3 border border-warning/20 col-span-2 min-w-0">
            <p className="text-2xs text-warning uppercase tracking-wider mb-2">Unresolved Template Variables</p>
            <p className="text-xs text-warning/80">
              {log.actionResult._unresolvedVars.length} variable{log.actionResult._unresolvedVars.length > 1 ? 's' : ''} could not be resolved: {log.actionResult._unresolvedVars.join(', ')}
            </p>
          </div>
        )}
        {log.error && (
          <div className="rounded-lg bg-danger/5 p-3 border border-danger/20 col-span-2 min-w-0">
            <p className="text-2xs text-danger uppercase tracking-wider mb-2">Error</p>
            <p className="text-xs text-danger/80 font-mono break-all">{sanitizeExecutionError(log.error)}</p>
          </div>
        )}
      </div>
    </motion.div>
  );
}

export default function LogsPage() {
  return (
    <Suspense fallback={null}>
      <LogsPageContent />
    </Suspense>
  );
}

function LogsPageContent() {
  const searchParams = useSearchParams();
  const initialStatus = searchParams.get('status') ?? 'all';
  const initialRuleId = searchParams.get('ruleId') ?? '';
  const { activeRepo } = useRepoContext();

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>(initialStatus);
  const [ruleIdFilter, setRuleIdFilter] = useState(initialRuleId);
  const [showShadow, setShowShadow] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const { getName, loading: namesLoading, error: rulesError, refetch: refetchRules } = useRulesData();
  const [retrying, setRetrying] = useState(false);
  const retryTimerRef = useRef<NodeJS.Timeout>();
  const handleRulesRetry = () => {
    setRetrying(true);
    refetchRules();
    retryTimerRef.current = setTimeout(() => setRetrying(false), 3000);
  };
  useEffect(() => () => clearTimeout(retryTimerRef.current), []);
  const isInitialMount = useRef(true);
  const prevRepoRef = useRef(activeRepo);

  const fetchExecutions = useCallback(
    () => apiClient.getExecutions({
      status: statusFilter === 'all' ? undefined : statusFilter as 'success',
      mode: showShadow ? undefined : 'live',
      repo: activeRepo ?? undefined,
      pageSize: 50,
      page,
    }),
    [statusFilter, showShadow, activeRepo, page],
  );

  const pollInterval = page === 1 ? 30_000 : 0;
  const { data: rawData, loading, error, refresh, isStale, lastSuccessAt } = usePoll(fetchExecutions, pollInterval, page === 1);

  useEffect(() => { setPage(1); }, [statusFilter, showShadow, activeRepo]);

  useEffect(() => {
    if (isInitialMount.current) { isInitialMount.current = false; return; }
    refresh();
  }, [statusFilter, showShadow, refresh]);

  useEffect(() => {
    if (prevRepoRef.current !== activeRepo) {
      prevRepoRef.current = activeRepo;
      refresh();
    }
  }, [activeRepo, refresh]);

  const logs: LogEntry[] = useMemo(() => {
    if (!rawData?.data) return [];
    return rawData.data.map((e) => ({
      id: e.id,
      ruleId: e.ruleId ?? '',
      ruleName: getName(e.ruleId ?? ''),
      status: e.status,
      mode: e.mode ?? 'live',
      durationMs: e.durationMs ?? 0,
      startedAt: e.startedAt ? new Date(e.startedAt).toISOString() : new Date().toISOString(),
      triggerData: e.triggerData,
      conditionResult: e.conditionResult != null ? { passed: Boolean(e.conditionResult), actualValue: null } : null,
      conditionData: e.conditionData ?? null,
      actionResult: e.actionResult,
      error: e.error ?? null,
    }));
  }, [rawData, getName]);

  const refreshing = loading && !rawData;

  const statuses = ['all', 'success', 'failure', 'skipped', 'timeout'];

  const filtered = logs
    .filter((l) => !ruleIdFilter || l.ruleId === ruleIdFilter)
    .filter((l) => !search || l.ruleName.toLowerCase().includes(search.toLowerCase()));

  const logStats = useMemo(() => {
    if (!rawData?.total) return [];
    const total = rawData.total;
    const successCount = logs.filter((l) => l.status === 'success').length;
    const failedCount = logs.filter((l) => l.status === 'failure').length;
    const skippedCount = logs.filter((l) => l.status === 'skipped').length;
    const timeoutCount = logs.filter((l) => l.status === 'timeout').length;
    return [
      { label: 'Total', value: total },
      { label: 'Passed', value: successCount, variant: 'success' as const },
      { label: 'Failed', value: failedCount, variant: 'danger' as const },
      { label: 'Skipped', value: skippedCount },
      { label: 'Timeout', value: timeoutCount, variant: 'warning' as const },
      { label: 'Success rate', value: logs.length > 0 ? `${Math.round((successCount / logs.length) * 100)}%` : '0%' },
    ];
  }, [rawData, logs]);

  const exportCsv = () => {
    const headers = 'Rule,Status,Simulated,Duration,Time,Error\n';
    const rows = filtered.map((l) =>
      `"${l.ruleName}","${l.status}","${isMockExecution(l) ? 'Yes' : 'No'}","${formatDuration(l.durationMs)}","${l.startedAt}","${l.error ?? ''}"`,
    ).join('\n');
    const blob = new Blob([headers + rows], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tinyops-executions.csv';
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filtered.length} entries to CSV`);
  };

  if (error && logs.length === 0) {
    return (
      <PageTransition>
        <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10">
            <AlertTriangle className="h-6 w-6 text-danger" />
          </div>
          <p className="text-sm text-content-secondary">{formatErrorForUser(error)}</p>
          <Button variant="secondary" size="sm" onClick={() => refresh()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition>
      <ScopeBadge />
      <PageHeader
        title="Activity"
        subtitle={
          rawData?.total != null
            ? filtered.length === rawData.total
              ? `${rawData.total} executions`
              : `${filtered.length} of ${rawData.total} executions`
            : undefined
        }
        actions={
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => refresh()}>
              <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
              Refresh
            </Button>
            <Button variant="secondary" size="sm" onClick={exportCsv} disabled={namesLoading}>
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </Button>
          </div>
        }
      />

      {logStats.length > 0 && !loading && <StatBar stats={logStats} className="mb-6" />}

      <StaleDataBanner visible={isStale} onRetry={refresh} context="Activity" lastSuccessAt={lastSuccessAt} />

      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-content-tertiary" />
        <input
          type="text"
          placeholder="Search by rule name..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full h-9 pl-10 pr-4 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
        />
      </div>

      <div role="radiogroup" aria-label="Filter by status" className="flex items-center gap-2 mb-6">
        <Filter className="h-3.5 w-3.5 text-content-tertiary" />
        {statuses.map((s) => (
          <button
            key={s}
            role="radio"
            aria-checked={statusFilter === s}
            onClick={() => setStatusFilter(s)}
            className={cn(
              'rounded-lg px-3 py-1.5 text-xs capitalize transition-colors',
              statusFilter === s
                ? 'bg-accent/10 text-accent border border-accent/30'
                : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary',
            )}
          >
            {s}
          </button>
        ))}
        <div className="ml-auto">
          <button
            onClick={() => setShowShadow(!showShadow)}
            className={cn(
              'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors',
              showShadow
                ? 'bg-purple-500/10 text-purple-300 border border-purple-500/30'
                : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary',
            )}
          >
            <Eye className="h-3 w-3" />
            Shadow runs
            <InfoTooltip text="Shadow runs are test executions that don't trigger real actions." side="bottom" />
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-edge overflow-hidden">
        <div className="grid grid-cols-[1fr_auto_auto_auto_32px] gap-4 px-5 py-3 text-2xs font-medium uppercase tracking-wider text-content-tertiary border-b border-edge bg-surface-secondary/50">
          <span>
            Rule
            {rulesError && (
              <button
                onClick={handleRulesRetry}
                disabled={retrying}
                className="ml-1.5 normal-case tracking-normal text-amber-500 hover:underline disabled:opacity-50"
              >
                (names unavailable — retry)
              </button>
            )}
          </span>
          <span>Status</span>
          <span>Duration</span>
          <span>Triggered</span>
          <span />
        </div>

        {filtered.length === 0 && !loading && rawData && rawData.total === 0 && (
          <div className="flex flex-col items-center justify-center py-12 px-4">
            {!showShadow ? (
              <>
                <Eye className="h-6 w-6 text-content-tertiary mb-2" />
                <p className="text-sm text-content-secondary mb-1">No live executions found</p>
                <p className="text-xs text-content-tertiary mb-2">Your rules may only have shadow runs</p>
                <button
                  onClick={() => setShowShadow(true)}
                  className="text-xs text-accent hover:underline"
                >
                  Show shadow runs
                </button>
              </>
            ) : (
              <>
                <Clock className="h-6 w-6 text-content-tertiary mb-2" />
                <p className="text-sm text-content-secondary">No executions found</p>
              </>
            )}
          </div>
        )}

        <StaggerList>
          {filtered.map((log) => {
            const isShadow = log.mode === 'shadow';
            const isMock = isMockExecution(log);
            const meta = statusMeta[(isMock ? 'timeout' : log.status) as keyof typeof statusMeta];
            const Icon = isShadow ? Eye : isMock ? FlaskConical : meta.icon;
            const isExpanded = expandedId === log.id;

            return (
              <StaggerItem key={log.id}>
                <div className={cn(
                  'border-b border-edge last:border-0 transition-colors',
                  isExpanded && meta.bg,
                  isShadow && 'bg-purple-500/[0.03]',
                )}>
                  <button
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? 'Collapse' : 'Expand'} details for ${log.ruleName}`}
                    onClick={() => setExpandedId(isExpanded ? null : log.id)}
                    className="w-full grid grid-cols-[1fr_auto_auto_auto_32px] gap-4 items-center px-5 py-3.5 hover:bg-surface-secondary/30 transition-colors text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Icon className={cn('h-4 w-4 shrink-0', isShadow ? 'text-purple-300' : meta.color, log.status === 'running' && 'animate-spin')} />
                      {namesLoading ? (
                        <Skeleton className="h-4 w-24 min-w-[120px]" />
                      ) : (
                        <Link
                          href={`/rules/${log.ruleId}`}
                          onClick={(e) => e.stopPropagation()}
                          className="text-sm text-content-primary truncate hover:text-accent transition-colors min-w-[120px]"
                        >
                          {log.ruleName}
                        </Link>
                      )}
                    </div>
                    {isMock ? (
                      <Tooltip content="This action was simulated. No external system was contacted.">
                        <span>
                          <Badge variant="warning" className="gap-1 cursor-help">
                            <FlaskConical className="h-3 w-3" />
                            simulated
                          </Badge>
                        </span>
                      </Tooltip>
                    ) : isShadow ? (
                      <Badge variant="shadow">shadow</Badge>
                    ) : log.status === 'skipped' && hasTypeMismatch(log.conditionData) ? (
                      <Tooltip content="Rule condition has a type mismatch — the data source returned a non-numeric value.">
                        <span>
                          <Badge variant="warning" className="gap-1">
                            type error
                          </Badge>
                        </span>
                      </Tooltip>
                    ) : log.status === 'skipped' && (log.conditionData as Record<string, unknown>)?.timeSkipReason ? (
                      <Tooltip content="Rule was skipped because a schedule constraint prevented execution.">
                        <span>
                          <Badge variant="warning" className="gap-1">
                            <Clock className="h-3 w-3" />
                            schedule
                          </Badge>
                        </span>
                      </Tooltip>
                    ) : (
                      <Badge variant={meta.badge}>{log.status}</Badge>
                    )}
                    <span className="text-xs text-content-tertiary font-mono">{formatDuration(log.durationMs)}</span>
                    <span className="text-xs text-content-tertiary">{formatTime(log.startedAt)}</span>
                    <ChevronDown className={cn(
                      'h-4 w-4 text-content-tertiary transition-transform duration-200',
                      isExpanded && 'rotate-180',
                    )} />
                  </button>
                  <AnimatePresence>
                    {isExpanded && <ExpandedDetail log={log} />}
                  </AnimatePresence>
                </div>
              </StaggerItem>
            );
          })}
        </StaggerList>
      </div>

      {rawData?.total != null && rawData.total > 50 && (
        <Pagination page={page} pageSize={50} total={rawData.total} onPageChange={setPage} className="mt-4" />
      )}

      <div className="flex items-center justify-center py-4">
        <p className="text-2xs text-content-tertiary">
          {page === 1 ? 'Auto-refreshes every 30 seconds' : 'Auto-refresh paused while browsing history'}
        </p>
      </div>

      {page > 1 && isStale && (
        <button
          onClick={() => { setPage(1); refresh(); }}
          className="mb-3 w-full rounded-lg bg-accent/5 border border-accent/20 py-2 text-center text-2xs text-accent hover:bg-accent/10 transition-colors"
        >
          New activity available — click to return to latest
        </button>
      )}
    </PageTransition>
  );
}
