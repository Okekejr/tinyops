'use client';

import { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { HealthScoreGauge } from '@/components/pr-health/health-score-gauge';
import { Skeleton } from '@/components/ui/skeleton';
import { ScoreBreakdown } from '@/components/dashboard/score-breakdown';
import { ContextualInfo } from '@/components/dashboard/contextual-tooltips';
import { TrendDelta } from '@/components/ui/trend-delta';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/format-relative-time';
import type { PackCategory, ScoreFactor, ScoreImprovement, ScoreMeta, ScoreFactorId } from '@tinyops/shared';

interface Zone {
  category: PackCategory;
  label: string;
  packId: string;
  activated: boolean;
  healthStatus: string;
}

interface ProtectionScoreProps {
  score: number;
  scoreFactors: ScoreFactor[];
  improvements: ScoreImprovement[];
  scoreMeta: ScoreMeta;
  zones: Zone[];
  totalPacks: number;
  activePacks: number;
  loading?: boolean;
  lastSuccessAt?: Date | null;
}

const SCORE_KEY = 'tinyops:last-protection-score';
const FACTORS_KEY = 'tinyops:last-score-factors';
const INTRO_KEY = 'tinyops:score-intro-seen';
const FACTOR_SNAPSHOT_VERSION = 1;

interface StoredFactorSnapshot {
  version: number;
  factors: Record<string, number>;
  timestamp: number;
}

const SYSTEM_CHANGE_KEY = 'tinyops:score-recalibrated-v1';
const SYSTEM_EXPLANATION = 'Your Protection Score now reflects all policies — a calculation improvement made it more accurate.';

const CHANGE_EXPLANATIONS: Record<ScoreFactorId, { up: string; down: string }> = {
  activeRules: { up: 'Score increased because you enabled more rules', down: 'Score decreased because rules were disabled' },
  repoCoverage: { up: 'Score improved with repo coverage', down: 'Score decreased because repo coverage changed' },
  enforcementStrength: { up: 'Score improved with stronger enforcement levels', down: 'Score decreased due to weaker enforcement' },
  passRate: { up: 'Your pass rate improved', down: 'Score decreased due to lower pass rate' },
  policyDiversity: { up: 'Score increased with more policy types', down: 'Score decreased due to fewer policy types' },
  infrastructureHealth: { up: 'Infrastructure health restored — rate limiting back to full operation.', down: 'Score decreased because rate limiting is temporarily using a backup method.' },
};

export function ProtectionScore({
  score,
  scoreFactors,
  improvements,
  scoreMeta,
  zones,
  totalPacks,
  loading,
  lastSuccessAt,
}: ProtectionScoreProps) {
  const protectionLevel = score;

  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const hasAnimated = useRef(false);
  const [showDelta, setShowDelta] = useState(false);
  const [lastScore, setLastScore] = useState<number | null>(null);
  const [showIntro, setShowIntro] = useState(false);
  const [changeExplanation, setChangeExplanation] = useState<string | null>(null);
  const [showExplanation, setShowExplanation] = useState(false);
  const mountTimestampRef = useRef<number | undefined>(undefined);
  if (mountTimestampRef.current === undefined) {
    try {
      const raw = localStorage.getItem(FACTORS_KEY);
      mountTimestampRef.current = raw ? (JSON.parse(raw) as StoredFactorSnapshot).timestamp : -1;
    } catch { mountTimestampRef.current = -1; }
  }

  // Score delta tracking
  useEffect(() => {
    if (loading || score === 0) return;
    try {
      const stored = localStorage.getItem(SCORE_KEY);
      if (stored !== null) {
        const prev = parseInt(stored, 10);
        if (!isNaN(prev) && prev !== score) {
          setLastScore(prev);
          setShowDelta(true);
          const timer = setTimeout(() => setShowDelta(false), 5000);
          return () => clearTimeout(timer);
        }
      }
    } catch { /* localStorage unavailable */ }
  }, [score, loading]);

  // Persist current score
  useEffect(() => {
    if (loading || score === 0) return;
    try { localStorage.setItem(SCORE_KEY, String(score)); } catch { /* noop */ }
  }, [score, loading]);

  // First-visit intro banner
  useEffect(() => {
    if (loading) return;
    try {
      if (!localStorage.getItem(INTRO_KEY)) {
        setShowIntro(true);
        const timer = setTimeout(() => {
          setShowIntro(false);
          localStorage.setItem(INTRO_KEY, 'true');
        }, 10000);
        return () => clearTimeout(timer);
      }
    } catch { /* noop */ }
  }, [loading]);

  // Score change explanation (when delta > 5 points)
  useEffect(() => {
    if (loading || scoreFactors.length === 0) return;
    try {
      const raw = localStorage.getItem(FACTORS_KEY);
      if (raw) {
        const snapshot: StoredFactorSnapshot = JSON.parse(raw);
        if (snapshot.version === FACTOR_SNAPSHOT_VERSION && lastScore !== null) {
          const delta = Math.abs(score - lastScore);
          if (delta > 5) {
            let biggestChange = 0;
            let biggestFactorId: ScoreFactorId | null = null;
            let direction: 'up' | 'down' = 'up';
            for (const factor of scoreFactors) {
              const prev = snapshot.factors[factor.id] ?? 0;
              const diff = factor.earned - prev;
              if (Math.abs(diff) > biggestChange) {
                biggestChange = Math.abs(diff);
                biggestFactorId = factor.id;
                direction = diff >= 0 ? 'up' : 'down';
              }
            }
            if (biggestFactorId) {
              setChangeExplanation(CHANGE_EXPLANATIONS[biggestFactorId][direction]);
              setShowExplanation(true);
              const timer = setTimeout(() => setShowExplanation(false), 8000);
              return () => clearTimeout(timer);
            }
          }
        }
      }
      // Persist current factors
      const newSnapshot: StoredFactorSnapshot = {
        version: FACTOR_SNAPSHOT_VERSION,
        factors: Object.fromEntries(scoreFactors.map((f) => [f.id, f.earned])),
        timestamp: Date.now(),
      };
      localStorage.setItem(FACTORS_KEY, JSON.stringify(newSnapshot));
    } catch { /* noop */ }
  }, [loading, scoreFactors, score, lastScore]);

  // System recalibration explanation (one-time, time-boxed to 7 days)
  useEffect(() => {
    if (loading || score === 0 || !lastScore) return;

    const previousTimestamp = mountTimestampRef.current;
    if (previousTimestamp && previousTimestamp > 0) {
      const daysSinceLastVisit = (Date.now() - previousTimestamp) / (1000 * 60 * 60 * 24);
      if (daysSinceLastVisit > 7) return;
    }

    const delta = score - lastScore;
    if (delta > 5) {
      try {
        const recalibrated = localStorage.getItem(SYSTEM_CHANGE_KEY);
        if (!recalibrated) {
          setChangeExplanation(SYSTEM_EXPLANATION);
          setShowExplanation(true);
          localStorage.setItem(SYSTEM_CHANGE_KEY, 'true');
        }
      } catch { /* localStorage unavailable */ }
    }
  }, [score, lastScore, loading]);

  const dismissIntro = () => {
    setShowIntro(false);
    try { localStorage.setItem(INTRO_KEY, 'true'); } catch { /* noop */ }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <div className="flex items-center gap-6">
          <Skeleton className="h-[100px] w-[100px] rounded-full shrink-0" />
          <div className="flex-1 space-y-3">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-4 w-48" />
            <div className="flex gap-2">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-16" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  const shouldAnimate = !hasAnimated.current;
  if (shouldAnimate) hasAnimated.current = true;

  return (
    <>
      <AnimatePresence>
        {showIntro && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            className="rounded-xl border border-accent/20 bg-accent/[0.04] p-3 mb-3 cursor-pointer"
            onClick={dismissIntro}
          >
            <p className="text-xs text-content-secondary">
              Your Protection Score starts at <span className="font-mono font-semibold text-accent">{score}</span>. Here&apos;s how to improve it.
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 20 }}
        className={cn(
          'rounded-xl border border-edge bg-surface-secondary p-5 transition-shadow relative overflow-hidden',
          protectionLevel >= 90 ? 'glow-accent'
            : protectionLevel >= 70 ? 'shadow-[0_0_20px_rgb(var(--status-warning)/0.15)]'
            : protectionLevel < 50 ? 'shadow-[0_0_20px_rgb(var(--status-danger)/0.18)]'
            : '',
          score < 50 && 'bg-danger/[0.02]',
        )}
      >
        {score >= 90 && (
          <div className="absolute inset-0 pointer-events-none score-pulse rounded-xl" />
        )}
        <div className="flex items-center gap-6 relative">
          <button
            onClick={() => setBreakdownOpen(true)}
            className={cn('shrink-0 cursor-pointer', scoreMeta.isWarmingUp && 'opacity-80')}
            aria-label="View score breakdown"
          >
            <div
              role="meter"
              aria-valuenow={score}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Protection Score: ${score} out of 100`}
            >
              <HealthScoreGauge score={score} size="md" />
            </div>
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <p className="text-sm font-semibold text-content-primary">Protection Score</p>
              {scoreMeta.isWarmingUp && (
                <span className="inline-flex items-center rounded-md bg-warning/10 px-1.5 py-0.5 text-2xs font-medium text-warning">
                  Warming up
                </span>
              )}
              <ContextualInfo
                tooltipKey="score"
                content="Your score reflects how much of your available protection is active. Enable more packs to increase it."
              />
              <div aria-live="polite">
                <AnimatePresence>
                  {showDelta && lastScore !== null && (
                    <motion.span
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.3 }}
                      className="ml-1"
                    >
                      <TrendDelta current={score} previous={lastScore} format="absolute" size="sm" />
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
            </div>

            {scoreMeta.isWarmingUp ? (
              <p className="text-xs text-content-tertiary mt-0.5">
                Your score is warming up. {scoreMeta.totalEvaluations} of 10 evaluations completed. Full scoring unlocks after more activity.
              </p>
            ) : (
              <p className="text-xs text-content-tertiary mt-0.5">
                {scoreMeta.scoreLabel} · {scoreFactors.length} factors measured
                {improvements.length > 0 && `. ${improvements.length} improvement${improvements.length > 1 ? 's' : ''} available.`}
              </p>
            )}

            <AnimatePresence>
              {showExplanation && changeExplanation && (
                <motion.p
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.3 }}
                  className="text-2xs text-accent mt-1"
                >
                  {changeExplanation}
                </motion.p>
              )}
            </AnimatePresence>

            {improvements.length > 0 && (
              <div className="mt-2 flex flex-col gap-1">
                {improvements.slice(0, 2).map((imp) => (
                  <Link
                    key={imp.id}
                    href={imp.actionHref}
                    className="flex items-center gap-2 text-xs hover:text-accent-muted transition-colors"
                  >
                    <span className="font-mono font-semibold text-accent">+{imp.points} pts</span>
                    <span className="text-content-secondary">{imp.title}</span>
                  </Link>
                ))}
              </div>
            )}

            <div className="flex items-center gap-3 mt-3">
              <button
                onClick={() => setBreakdownOpen(true)}
                className="text-xs text-accent hover:text-accent-muted transition-colors"
              >
                See breakdown
              </button>
              <span className="text-edge">&middot;</span>
              <Link
                href="/dashboard/analytics"
                className="text-xs text-accent hover:text-accent-muted transition-colors"
              >
                View Analytics
              </Link>
              {lastSuccessAt && (
                <>
                  <span className="text-edge">&middot;</span>
                  <span className="text-xs text-content-tertiary font-mono">
                    Updated {formatRelativeTime(lastSuccessAt)}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      </motion.div>

      <ScoreBreakdown
        open={breakdownOpen}
        onClose={() => setBreakdownOpen(false)}
        score={score}
        scoreFactors={scoreFactors}
        improvements={improvements}
        scoreMeta={scoreMeta}
        zones={zones}
        totalPacks={totalPacks}
      />
    </>
  );
}
