'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { apiClient } from '@/lib/api-client';
import { formatErrorForUser } from '@/lib/format-error';
import { sanitizeExecutionError } from '@/lib/sanitize-execution-error';
import { usePoll } from '@/hooks/use-poll';
import { StaleDataBanner } from '@/components/ui/stale-indicator';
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
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { cn } from '@/lib/utils';

const statusMeta = {
  success: { icon: CheckCircle2, color: 'text-success', badge: 'success' as const, bg: 'bg-success/5' },
  failure: { icon: XCircle, color: 'text-danger', badge: 'danger' as const, bg: 'bg-danger/5' },
  skipped: { icon: MinusCircle, color: 'text-content-tertiary', badge: 'default' as const, bg: 'bg-surface-tertiary/50' },
  timeout: { icon: AlertTriangle, color: 'text-warning', badge: 'warning' as const, bg: 'bg-warning/5' },
  running: { icon: Loader2, color: 'text-accent', badge: 'accent' as const, bg: 'bg-accent/5' },
};

interface LogEntry {
  id: string;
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
        {log.actionResult != null && (
          <div className="rounded-lg bg-surface-primary p-3 border border-edge col-span-2 min-w-0">
            <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-2">Action Result</p>
            <pre className="text-xs font-mono text-content-secondary leading-relaxed overflow-auto max-h-80 whitespace-pre-wrap break-all">
              {JSON.stringify(log.actionResult, null, 2)}
            </pre>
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
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showShadow, setShowShadow] = useState(false);

  const fetchExecutions = useCallback(
    () => apiClient.getExecutions({
      status: statusFilter === 'all' ? undefined : statusFilter as 'success',
      pageSize: 50,
    }),
    [statusFilter],
  );

  const { data: rawData, loading, error, refresh, isStale, lastSuccessAt } = usePoll(fetchExecutions, 30_000);

  // Immediate re-fetch when filter changes (usePoll doesn't restart on fn change).
  // `refresh` is a stable useCallback([], []) reference, so this only fires on statusFilter change.
  useEffect(() => { refresh(); }, [statusFilter, refresh]);

  const logs: LogEntry[] = useMemo(() => {
    if (!rawData?.data) return [];
    return rawData.data.map((e) => ({
      id: e.id,
      ruleName: e.ruleId ?? 'Unknown',
      status: e.status,
      mode: (e as unknown as { mode: string }).mode ?? 'live',
      durationMs: e.durationMs ?? 0,
      startedAt: e.startedAt ? new Date(e.startedAt).toISOString() : new Date().toISOString(),
      triggerData: e.triggerData,
      conditionResult: e.conditionResult != null ? { passed: Boolean(e.conditionResult), actualValue: null } : null,
      conditionData: (e as unknown as { conditionData: unknown }).conditionData ?? null,
      actionResult: e.actionResult,
      error: e.error ?? null,
    }));
  }, [rawData]);

  const refreshing = loading && !rawData;

  const statuses = ['all', 'success', 'failure', 'skipped', 'timeout'];

  const filtered = logs
    .filter((l) => showShadow || l.mode !== 'shadow')
    .filter((l) => statusFilter === 'all' || l.status === statusFilter);

  const exportCsv = () => {
    const headers = 'Rule,Status,Simulated,Duration,Time,Error\n';
    const rows = logs.map((l) =>
      `"${l.ruleName}","${l.status}","${isMockExecution(l) ? 'Yes' : 'No'}","${formatDuration(l.durationMs)}","${l.startedAt}","${l.error ?? ''}"`,
    ).join('\n');
    const blob = new Blob([headers + rows], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tinyops-executions.csv';
    a.click();
    URL.revokeObjectURL(url);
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
      <div className="flex items-center justify-between mb-8">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Execution Logs</h2>
          <p className="text-sm text-content-tertiary mt-1">{logs.length} executions</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => refresh()}>
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            Refresh
          </Button>
          <Button variant="secondary" size="sm" onClick={exportCsv}>
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
        </div>
      </div>

      <StaleDataBanner visible={isStale} onRetry={refresh} context="Execution logs" lastSuccessAt={lastSuccessAt} />

      <div className="flex items-center gap-2 mb-6">
        <Filter className="h-3.5 w-3.5 text-content-tertiary" />
        {statuses.map((s) => (
          <button
            key={s}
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
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-edge overflow-hidden">
        <div className="grid grid-cols-[1fr_auto_auto_auto_32px] gap-4 px-5 py-3 text-2xs font-medium uppercase tracking-wider text-content-tertiary border-b border-edge bg-surface-secondary/50">
          <span>Rule</span>
          <span>Status</span>
          <span>Duration</span>
          <span>Triggered</span>
          <span />
        </div>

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
                  isShadow && 'border-l-2 border-l-purple-500/30',
                )}>
                  <button
                    onClick={() => setExpandedId(isExpanded ? null : log.id)}
                    className="w-full grid grid-cols-[1fr_auto_auto_auto_32px] gap-4 items-center px-5 py-3.5 hover:bg-surface-secondary/30 transition-colors text-left"
                  >
                    <div className="flex items-center gap-3">
                      <Icon className={cn('h-4 w-4 shrink-0', isShadow ? 'text-purple-300' : meta.color, log.status === 'running' && 'animate-spin')} />
                      <span className="text-sm text-content-primary truncate">{log.ruleName}</span>
                    </div>
                    {isMock ? (
                      <span title="This action was simulated — no external system was contacted">
                        <Badge variant="warning" className="gap-1 cursor-help">
                          <FlaskConical className="h-3 w-3" />
                          simulated
                        </Badge>
                      </span>
                    ) : isShadow ? (
                      <Badge variant="shadow">shadow</Badge>
                    ) : log.status === 'skipped' && (log.conditionData as Record<string, unknown>)?.timeSkipReason ? (
                      <Badge variant="warning" className="gap-1">
                        <Clock className="h-3 w-3" />
                        schedule
                      </Badge>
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

      <div className="flex items-center justify-center py-4">
        <p className="text-2xs text-content-tertiary">Auto-refreshes every 30 seconds</p>
      </div>
    </PageTransition>
  );
}
