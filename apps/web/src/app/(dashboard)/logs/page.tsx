'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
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

const mockLogs = [
  { id: 'e1', ruleName: 'Vercel Cost Guard', status: 'success', durationMs: 234, startedAt: '2025-04-25T09:00:00Z', triggerData: { source: 'cron', schedule: '0 9 * * *' }, conditionResult: { passed: true, actualValue: 47.2 }, actionResult: { sent: true, channel: '#alerts' }, error: null },
  { id: 'e2', ruleName: 'PR Without Tests', status: 'success', durationMs: 187, startedAt: '2025-04-25T08:45:00Z', triggerData: { event: 'pull_request.opened', pr: 42 }, conditionResult: { passed: true, actualValue: ['src/app.ts'] }, actionResult: { commented: true }, error: null },
  { id: 'e3', ruleName: 'Vercel Cost Guard', status: 'skipped', durationMs: 45, startedAt: '2025-04-24T09:00:00Z', triggerData: { source: 'cron' }, conditionResult: { passed: false, actualValue: 23.5 }, actionResult: null, error: null },
  { id: 'e4', ruleName: 'Supabase Row Limit', status: 'success', durationMs: 312, startedAt: '2025-04-24T08:00:00Z', triggerData: { source: 'poll' }, conditionResult: { passed: true, actualValue: 15200 }, actionResult: { sent: true, to: 'admin@test.com' }, error: null },
  { id: 'e5', ruleName: 'Deploy Notification', status: 'failure', durationMs: 1204, startedAt: '2025-04-23T14:30:00Z', triggerData: { event: 'push', ref: 'refs/heads/main' }, conditionResult: null, actionResult: null, error: 'Slack API error: channel_not_found' },
  { id: 'e6', ruleName: 'Vercel Cost Guard', status: 'timeout', durationMs: 30000, startedAt: '2025-04-22T09:00:00Z', triggerData: { source: 'cron' }, conditionResult: null, actionResult: null, error: 'Rule execution exceeded 30000ms' },
];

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

function ExpandedDetail({ log }: { log: typeof mockLogs[0] }) {
  return (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
      className="overflow-hidden"
    >
      <div className="px-5 pb-4 pt-1 grid grid-cols-2 gap-4">
        <div className="rounded-lg bg-surface-primary p-3 border border-edge">
          <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-2">Trigger Data</p>
          <pre className="text-xs font-mono text-content-secondary leading-relaxed">
            {JSON.stringify(log.triggerData, null, 2)}
          </pre>
        </div>
        <div className="rounded-lg bg-surface-primary p-3 border border-edge">
          <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-2">Condition Result</p>
          {log.conditionResult ? (
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Badge variant={log.conditionResult.passed ? 'success' : 'default'}>
                  {log.conditionResult.passed ? 'Passed' : 'Failed'}
                </Badge>
              </div>
              <p className="text-xs text-content-secondary font-mono">
                Value: {JSON.stringify(log.conditionResult.actualValue)}
              </p>
            </div>
          ) : (
            <p className="text-xs text-content-tertiary">No condition evaluated</p>
          )}
        </div>
        {log.actionResult && (
          <div className="rounded-lg bg-surface-primary p-3 border border-edge">
            <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-2">Action Result</p>
            <pre className="text-xs font-mono text-content-secondary leading-relaxed">
              {JSON.stringify(log.actionResult, null, 2)}
            </pre>
          </div>
        )}
        {log.error && (
          <div className="rounded-lg bg-danger/5 p-3 border border-danger/20">
            <p className="text-2xs text-danger uppercase tracking-wider mb-2">Error</p>
            <p className="text-xs text-danger/80 font-mono">{log.error}</p>
          </div>
        )}
      </div>
    </motion.div>
  );
}

export default function LogsPage() {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [refreshing, setRefreshing] = useState(false);

  const statuses = ['all', 'success', 'failure', 'skipped', 'timeout'];

  const filtered = statusFilter === 'all'
    ? mockLogs
    : mockLogs.filter((l) => l.status === statusFilter);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 800);
  }, []);

  useEffect(() => {
    const interval = setInterval(handleRefresh, 30_000);
    return () => clearInterval(interval);
  }, [handleRefresh]);

  const exportCsv = () => {
    const headers = 'Rule,Status,Duration,Time,Error\n';
    const rows = mockLogs.map((l) =>
      `"${l.ruleName}","${l.status}","${formatDuration(l.durationMs)}","${l.startedAt}","${l.error ?? ''}"`,
    ).join('\n');
    const blob = new Blob([headers + rows], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tinyops-executions.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <PageTransition>
      <div className="flex items-center justify-between mb-8">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Execution Logs</h2>
          <p className="text-sm text-content-tertiary mt-1">{mockLogs.length} executions total</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={handleRefresh}>
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            Refresh
          </Button>
          <Button variant="secondary" size="sm" onClick={exportCsv}>
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
        </div>
      </div>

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
      </div>

      <div className="rounded-xl border border-edge overflow-hidden">
        <div className="grid grid-cols-[1fr_90px_80px_120px_32px] gap-4 px-5 py-3 text-2xs font-medium uppercase tracking-wider text-content-tertiary border-b border-edge bg-surface-secondary/50">
          <span>Rule</span>
          <span>Status</span>
          <span>Duration</span>
          <span>Triggered</span>
          <span />
        </div>

        <StaggerList>
          {filtered.map((log) => {
            const meta = statusMeta[log.status as keyof typeof statusMeta];
            const Icon = meta.icon;
            const isExpanded = expandedId === log.id;

            return (
              <StaggerItem key={log.id}>
                <div className={cn('border-b border-edge last:border-0 transition-colors', isExpanded && meta.bg)}>
                  <button
                    onClick={() => setExpandedId(isExpanded ? null : log.id)}
                    className="w-full grid grid-cols-[1fr_90px_80px_120px_32px] gap-4 items-center px-5 py-3.5 hover:bg-surface-secondary/30 transition-colors text-left"
                  >
                    <div className="flex items-center gap-3">
                      <Icon className={cn('h-4 w-4 shrink-0', meta.color, log.status === 'running' && 'animate-spin')} />
                      <span className="text-sm text-content-primary truncate">{log.ruleName}</span>
                    </div>
                    <Badge variant={meta.badge}>{log.status}</Badge>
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
