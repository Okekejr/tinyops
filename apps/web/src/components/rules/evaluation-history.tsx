'use client';

import { useState, useEffect } from 'react';
import { History, ChevronDown, RefreshCw } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { formatRelative } from '@/lib/format-time';
import { cn } from '@/lib/utils';

interface EvaluationRow {
  id: string;
  status: string;
  mode: string;
  conditionResult: boolean | null;
  conditionData: unknown;
  actionResult: unknown;
  error: string | null;
  durationMs: number | null;
  startedAt: string;
  completedAt: string | null;
}

export function EvaluationHistory({ ruleId, triggerType }: { ruleId: string; triggerType: string }) {
  const [evaluations, setEvaluations] = useState<EvaluationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);

  const fetchEvaluations = () => {
    setLoading(true);
    apiClient.getRuleEvaluations(ruleId, 30)
      .then((data) => setEvaluations(data.evaluations))
      .catch(() => setEvaluations([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchEvaluations(); }, [ruleId]);

  if (loading) return <div className="h-20 rounded-xl bg-surface-secondary animate-pulse" />;

  if (evaluations.length === 0) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary/20 px-4 py-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-content-tertiary" />
          <span className="text-sm text-content-tertiary">
            {triggerType === 'webhook'
              ? 'No evaluations yet. This rule will evaluate when your webhook fires. Send a test event or use Test Run above.'
              : 'No evaluations yet. This rule will evaluate on its next scheduled run (typically every 5–15 minutes). Use Test Run above to verify it now.'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-edge overflow-hidden">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between px-4 py-3 bg-surface-secondary/50 hover:bg-surface-secondary transition-colors focus:outline-none focus:ring-2 focus:ring-accent/30 focus:ring-inset"
        aria-expanded={expanded}
        aria-label="Toggle evaluation history"
      >
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-content-tertiary" />
          <span className="text-sm font-medium text-content-primary">Evaluation History</span>
          <span className="text-2xs text-content-tertiary">
            {evaluations.length < 30 ? `${evaluations.length} total` : `Last ${evaluations.length}`}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); fetchEvaluations(); }}
            disabled={loading}
            className="p-1 hover:bg-surface-primary rounded-md transition-colors disabled:opacity-50"
            aria-label="Refresh evaluation history"
          >
            <RefreshCw className={cn('h-3.5 w-3.5 text-content-tertiary', loading && 'animate-spin')} />
          </button>
          <ChevronDown className={cn('h-4 w-4 text-content-tertiary transition-transform', expanded && 'rotate-180')} />
        </div>
      </button>
      {expanded && (
        <div className="divide-y divide-edge">
          {evaluations.map((ev) => {
            const isGracePeriod = ev.status === 'skipped' && (ev.actionResult as Record<string, unknown>)?.gracePeriod === true;
            const rowSummary = isGracePeriod
              ? 'Grace period: would have triggered'
              : ev.status === 'skipped' && ev.conditionResult === false
                ? 'Condition not met'
                : ev.status === 'success'
                  ? 'Triggered'
                  : ev.error ?? ev.status;

            return (
              <div key={ev.id}>
                <button
                  type="button"
                  onClick={() => setExpandedRow(expandedRow === ev.id ? null : ev.id)}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-xs hover:bg-surface-secondary/30 transition-colors text-left"
                  aria-label={rowSummary}
                  onKeyDown={(e) => { if (e.key === 'Escape' && expandedRow === ev.id) setExpandedRow(null); }}
                >
                  <span className={cn(
                    'h-2 w-2 rounded-full shrink-0',
                    ev.status === 'success' && 'bg-success',
                    ev.status === 'failure' && 'bg-danger',
                    ev.status === 'skipped' && !isGracePeriod && 'bg-content-tertiary/50',
                    ev.status === 'skipped' && isGracePeriod && 'bg-warning',
                    ev.status === 'timeout' && 'bg-orange-500',
                  )} />
                  <span className="text-content-secondary font-mono w-24 shrink-0" title={new Date(ev.startedAt).toLocaleString()}>
                    {formatRelative(ev.startedAt)}
                  </span>
                  {ev.mode === 'shadow' && (
                    <span className="px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-400 text-2xs shrink-0">Shadow</span>
                  )}
                  <span className="text-content-secondary flex-1 truncate" title={rowSummary}>
                    {rowSummary}
                  </span>
                  {ev.durationMs != null && (
                    <span className="text-content-tertiary text-2xs shrink-0">{ev.durationMs}ms</span>
                  )}
                </button>
                {expandedRow === ev.id && (
                  <div className="px-4 py-3 bg-surface-secondary/30 text-2xs font-mono text-content-tertiary border-t border-edge/50">
                    <div className="space-y-1">
                      {ev.conditionData != null && (
                        <p>Condition data: {JSON.stringify(ev.conditionData)}</p>
                      )}
                      {ev.error && <p className="text-danger">Error: {ev.error}</p>}
                      {isGracePeriod && (
                        <p className="text-warning">Delayed after system update. Rule will fire normally on next evaluation.</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
