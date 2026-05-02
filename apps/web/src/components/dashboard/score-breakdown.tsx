'use client';

import { useState, useCallback } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Copy, Check as CheckIcon } from 'lucide-react';
import { Sheet } from '@/components/ui/sheet';
import { HealthScoreGauge } from '@/components/pr-health/health-score-gauge';
import { ScoreFactorBar } from '@/components/dashboard/score-factor-bar';
import { ScoreImprovementCard } from '@/components/dashboard/score-improvement-card';
import { StaggerList, StaggerItem } from '@/components/ui/motion';
import type { PackCategory, ScoreFactor, ScoreImprovement, ScoreMeta } from '@tinyops/shared';

interface Zone {
  category: PackCategory;
  label: string;
  packId: string;
  activated: boolean;
  healthStatus: string;
}

interface ScoreBreakdownProps {
  open: boolean;
  onClose: () => void;
  score: number;
  scoreFactors: ScoreFactor[];
  improvements: ScoreImprovement[];
  scoreMeta: ScoreMeta;
  zones: Zone[];
  totalPacks: number;
}

const DISMISS_KEY = 'tinyops:dismissed-improvements';

function getDismissed(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(DISMISS_KEY);
    return raw ? new Set(JSON.parse(raw)) : new Set();
  } catch {
    return new Set();
  }
}

function saveDismissed(ids: Set<string>) {
  localStorage.setItem(DISMISS_KEY, JSON.stringify([...ids]));
}

export function ScoreBreakdown({
  open,
  onClose,
  score,
  scoreFactors,
  improvements,
  scoreMeta,
}: ScoreBreakdownProps) {
  const [copied, setCopied] = useState(false);
  const [dismissed, setDismissed] = useState<Set<string>>(getDismissed);

  const visibleImprovements = improvements.filter((i) => !dismissed.has(i.id));

  const handleDismiss = useCallback((id: string) => {
    const next = new Set(dismissed);
    next.add(id);
    setDismissed(next);
    saveDismissed(next);
  }, [dismissed]);

  const handleCopy = useCallback(() => {
    const factorList = scoreFactors
      .map((f) => `${f.label}: ${f.earned}/${f.max}`)
      .join(', ');
    const text = `TinyOps Protection: ${score}% (${scoreMeta.scoreLabel}) — ${factorList}`;
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }, [score, scoreFactors, scoreMeta]);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Protection Score Breakdown"
      description={scoreMeta.scoreLabel}
    >
      <div className="flex flex-col items-center mb-6">
        <HealthScoreGauge score={score} size="lg" />
      </div>

      {scoreMeta.isWarmingUp && (
        <div className="rounded-lg bg-warning/10 border border-warning/20 p-3 mb-6">
          <p className="text-xs text-warning">
            Your score is warming up. Some factors need more evaluation data to be accurate.
          </p>
        </div>
      )}

      <div className="mb-6">
        <h3 className="text-xs font-semibold text-content-primary uppercase tracking-wider mb-3">
          Score Factors
        </h3>
        <StaggerList className="space-y-4">
          {scoreFactors.map((factor) => (
            <StaggerItem key={factor.id}>
              <ScoreFactorBar factor={factor} />
            </StaggerItem>
          ))}
        </StaggerList>
      </div>

      {visibleImprovements.length > 0 && (
        <div className="mb-6">
          <h3 className="text-xs font-semibold text-content-primary uppercase tracking-wider mb-3">
            Improve Your Score
          </h3>
          <div className="space-y-3">
            <AnimatePresence>
              {visibleImprovements.map((imp) => (
                <ScoreImprovementCard
                  key={imp.id}
                  improvement={imp}
                  onDismiss={handleDismiss}
                />
              ))}
            </AnimatePresence>
          </div>
        </div>
      )}

      <div className="pt-4 border-t border-edge/30">
        <button
          onClick={handleCopy}
          className="flex items-center gap-1.5 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
        >
          {copied ? (
            <>
              <CheckIcon className="h-3.5 w-3.5 text-success" />
              Copied!
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copy summary
            </>
          )}
        </button>
      </div>
    </Sheet>
  );
}
