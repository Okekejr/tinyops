'use client';

import { motion } from 'framer-motion';
import { StatCard } from '@/components/dashboard/stat-card';
import { ConfidenceMeter } from './confidence-meter';

interface ConfidenceData {
  mode: string;
  successCount: number;
  evaluationCount: number;
  requiredRuns: number;
  totalShadowRuns: number;
  failedRuns: number;
  lastShadowRun: string | null;
  readyToGoLive: boolean;
}

interface SimulationSummaryProps {
  confidence: ConfidenceData;
  onGoLive: () => void;
  loading?: boolean;
}

function getPlanLabel(requiredRuns: number): string {
  if (requiredRuns === 3) return 'Team';
  if (requiredRuns === 5) return 'Pro';
  return 'Free';
}

export function SimulationSummary({ confidence, onGoLive, loading }: SimulationSummaryProps) {
  const successRate = confidence.totalShadowRuns > 0
    ? Math.round((confidence.successCount / confidence.totalShadowRuns) * 100)
    : 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      className="mb-8 space-y-4"
    >
      <div className="flex items-center justify-between">
        <p className="text-2xs text-content-tertiary uppercase tracking-wider font-medium">Watch Mode</p>
        <p className="text-2xs text-content-tertiary">
          {confidence.successCount} of {confidence.requiredRuns} runs required ({getPlanLabel(confidence.requiredRuns)} plan)
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard
          label="Watch Runs"
          value={String(confidence.totalShadowRuns)}
          loading={loading}
        />
        <StatCard
          label="Success Rate"
          value={confidence.totalShadowRuns > 0 ? `${successRate}%` : '—'}
          loading={loading}
        />
        <StatCard
          label="Checks"
          value={String(confidence.evaluationCount)}
          loading={loading}
        />
        <StatCard
          label="Failed"
          value={String(confidence.failedRuns)}
          loading={loading}
        />
      </div>

      <ConfidenceMeter
        successCount={confidence.successCount}
        evaluationCount={confidence.evaluationCount}
        requiredRuns={confidence.requiredRuns}
        lastShadowRun={confidence.lastShadowRun}
        readyToGoLive={confidence.readyToGoLive}
        onGoLive={onGoLive}
      />

      {!confidence.readyToGoLive && confidence.totalShadowRuns > 0 && (
        <p className="text-xs text-content-tertiary">
          Promotion threshold: {confidence.requiredRuns} successful runs needed to go live
        </p>
      )}
    </motion.div>
  );
}
