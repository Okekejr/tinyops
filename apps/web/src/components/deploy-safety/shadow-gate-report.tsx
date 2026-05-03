'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { EmptyState } from '@/components/ui/empty-state';
import { formatRelativeTime } from '@/lib/format-relative-time';

interface GateResult {
  name: string;
  passed: boolean;
  detail: string;
}

interface ShadowResult {
  executionId: string;
  evaluatedAt: string;
  gates: GateResult[];
  wouldHaveBlocked: boolean;
}

interface ShadowGateSummary {
  totalEvaluated: number;
  wouldHaveBlocked: number;
  gatePassRates: Array<{ gate: string; passRate: number; total: number }>;
  recentResults: ShadowResult[];
}

interface ShadowGateReportProps {
  summary: ShadowGateSummary | null;
  loading?: boolean;
}

function PassRateBar({ gate, passRate, index }: { gate: string; passRate: number; index: number }) {
  const shouldReduceMotion = useReducedMotion();
  const color = passRate > 90 ? 'bg-success' : passRate > 50 ? 'bg-warning' : 'bg-danger';
  const textColor = passRate > 90 ? 'text-success' : passRate > 50 ? 'text-warning' : 'text-danger';

  return (
    <div className="flex items-center gap-3">
      <span className="text-2xs text-content-tertiary w-24 shrink-0 truncate">{gate}</span>
      <div className="flex-1 h-1.5 rounded-full bg-bg-raised overflow-hidden">
        <motion.div
          className={`h-full rounded-full ${color}`}
          initial={shouldReduceMotion ? { width: `${passRate}%` } : { width: 0 }}
          animate={{ width: `${passRate}%` }}
          transition={{ duration: 0.6, ease: [0.4, 0, 0.2, 1], delay: index * 0.1 }}
        />
      </div>
      <span className={`text-2xs font-mono ${textColor} w-10 text-right`}>{Math.round(passRate)}%</span>
    </div>
  );
}

export function ShadowGateReport({ summary, loading }: ShadowGateReportProps) {
  if (loading) {
    return (
      <div className="rounded-xl border border-dashed border-edge/50 bg-surface-secondary/50 p-5 animate-pulse">
        <div className="h-4 w-32 bg-bg-raised rounded mb-4" />
        <div className="space-y-3">
          <div className="h-3 w-48 bg-bg-raised rounded" />
          <div className="h-1.5 bg-bg-raised rounded-full" />
          <div className="h-1.5 bg-bg-raised rounded-full" />
        </div>
      </div>
    );
  }

  if (!summary || summary.totalEvaluated === 0) {
    return (
      <div className="rounded-xl border border-dashed border-edge/50 bg-surface-secondary/50 p-5">
        <div className="flex items-center gap-2 mb-4">
          <Badge variant="shadow" size="sm">Shadow</Badge>
          <span className="text-xs font-medium text-content-secondary">Gate Simulation</span>
        </div>
        <EmptyState
          compact
          icon={<ShieldCheck className="h-5 w-5 text-content-tertiary" />}
          title="No gate simulations yet"
          description="Shadow gates will appear after your next deploy to main."
        />
      </div>
    );
  }

  const flaggedCount = summary.wouldHaveBlocked;
  const total = summary.totalEvaluated;
  const recentToShow = summary.recentResults.slice(0, 5);

  return (
    <div className="rounded-xl border border-dashed border-edge/50 bg-surface-secondary/50 p-5">
      <div className="flex items-center gap-2 mb-4">
        <Badge variant="shadow" size="sm">Shadow</Badge>
        <span className="text-xs font-medium text-content-secondary">Gate Simulation</span>
        <InfoTooltip text="Shows what deploy gates would have decided on recent deploys. Nothing is blocked — this is observation mode." />
      </div>

      <p className="text-sm text-content-primary mb-1">
        {flaggedCount > 0 ? (
          <>
            <span className="text-warning font-medium">{flaggedCount}</span>
            {' '}of {total} recent deploys would have triggered a warning
          </>
        ) : (
          <>All {total} recent deploys would have passed</>
        )}
      </p>
      <p className="text-2xs text-content-tertiary mb-4">This is informational only — nothing was blocked.</p>

      {summary.gatePassRates.length > 0 && (
        <div className="space-y-2 mb-4">
          {summary.gatePassRates.map((g, i) => (
            <PassRateBar key={g.gate} gate={g.gate} passRate={g.passRate} index={i} />
          ))}
        </div>
      )}

      {recentToShow.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-2xs font-medium text-content-tertiary uppercase tracking-wider mb-2">Recent</p>
          {recentToShow.map((result) => (
            <div key={result.executionId} className="flex items-center gap-2 text-2xs">
              <span className="text-content-tertiary w-20 shrink-0">
                {formatRelativeTime(result.evaluatedAt)}
              </span>
              <div className="flex items-center gap-1">
                {result.gates.map((g) => (
                  <span
                    key={g.name}
                    className={`h-2 w-2 rounded-full ${g.passed ? 'bg-success' : 'bg-danger'}`}
                    title={`${g.name}: ${g.passed ? 'passed' : g.detail}`}
                  />
                ))}
              </div>
              <span className={result.wouldHaveBlocked ? 'text-warning' : 'text-content-tertiary'}>
                {result.wouldHaveBlocked ? 'Would warn' : 'All clear'}
              </span>
            </div>
          ))}
        </div>
      )}

      {total >= 20 && flaggedCount / total < 0.05 && (
        <p className="text-2xs text-accent mt-4">
          Gate simulation has been consistent. Enforcement options coming soon.
        </p>
      )}
    </div>
  );
}
