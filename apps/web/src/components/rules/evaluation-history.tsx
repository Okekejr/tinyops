'use client';

import { useState, useEffect } from 'react';
import { History, ChevronDown, RefreshCw, Loader2 } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { formatRelative } from '@/lib/format-time';
import { hasTypeMismatch, hasUnresolvedVars } from '@/lib/type-guards';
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
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);

  const fetchEvaluations = () => {
    setLoading(true);
    apiClient.getRuleEvaluations(ruleId, 30)
      .then((data) => {
        setEvaluations(data.evaluations);
        setHasMore(data.evaluations.length === 30);
      })
      .catch(() => setEvaluations([]))
      .finally(() => setLoading(false));
  };

  const loadOlder = async () => {
    if (evaluations.length === 0) return;
    setLoadingMore(true);
    try {
      const oldest = evaluations[evaluations.length - 1];
      const data = await apiClient.getRuleEvaluations(ruleId, 30, oldest.startedAt);
      setEvaluations(prev => [...prev, ...data.evaluations]);
      setHasMore(data.evaluations.length === 30);
    } catch {
      // best effort
    } finally {
      setLoadingMore(false);
    }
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
        <div className="divide-y divide-edge" data-scroll-container>
          {evaluations.map((ev) => {
            const isGracePeriod = ev.status === 'skipped' && (ev.actionResult as Record<string, unknown>)?.gracePeriod === true;
            const isTypeMismatch = ev.status === 'skipped' && ev.conditionResult === false && hasTypeMismatch(ev.conditionData);
            const rowSummary = isGracePeriod
              ? 'Grace period: would have triggered'
              : isTypeMismatch
                ? 'Type error'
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
                    ev.status === 'skipped' && !isGracePeriod && !isTypeMismatch && 'bg-content-tertiary/50',
                    ev.status === 'skipped' && isGracePeriod && 'bg-warning',
                    isTypeMismatch && 'bg-warning',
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
                      {hasTypeMismatch(ev.conditionData) ? (
                        <div className="rounded-md bg-warning/5 border border-warning/20 p-3 font-sans">
                          <p className="font-medium text-warning">{ev.conditionData.typeMismatch.message}</p>
                          <p className="mt-1 text-content-tertiary">
                            Check that your condition uses a numeric field, or change the operator to &quot;contains&quot; for text comparisons.
                          </p>
                        </div>
                      ) : ev.conditionData != null ? (
                        <p>Condition data: {JSON.stringify(ev.conditionData)}</p>
                      ) : null}
                      {hasUnresolvedVars(ev.actionResult) && (
                        <div className="rounded-md bg-warning/5 border border-warning/20 p-3 font-sans">
                          <p className="font-medium text-warning">
                            {ev.actionResult._unresolvedVars.length} template variable{ev.actionResult._unresolvedVars.length > 1 ? 's' : ''} could not be resolved
                          </p>
                          <p className="mt-1 text-content-tertiary">
                            Variables: {ev.actionResult._unresolvedVars.join(', ')}. The notification was sent with placeholder text. Edit your rule&apos;s action template to fix this.
                          </p>
                        </div>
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
          {hasMore && (
            <button
              onClick={loadOlder}
              disabled={loadingMore}
              className="w-full py-3 text-center text-2xs text-accent/80 hover:text-accent hover:bg-accent/5 transition-all border-t border-edge/30 font-medium"
            >
              {loadingMore ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-3 w-3 animate-spin" /> Loading...
                </span>
              ) : (
                'Load older evaluations'
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
