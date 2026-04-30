'use client';

import { useState, useRef } from 'react';
import Link from 'next/link';
import { HealthScoreGauge } from '@/components/pr-health/health-score-gauge';
import { GSAPCounter } from '@/components/motion/gsap-animations';
import { Skeleton } from '@/components/ui/skeleton';
import { ScoreBreakdown } from '@/components/dashboard/score-breakdown';
import { ContextualInfo } from '@/components/dashboard/contextual-tooltips';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/format-relative-time';
import type { PackCategory } from '@tinyops/shared';

interface Zone {
  category: PackCategory;
  label: string;
  packId: string;
  activated: boolean;
  healthStatus: string;
}

interface ProtectionScoreProps {
  score: number;
  zones: Zone[];
  totalPacks: number;
  activePacks: number;
  loading?: boolean;
  lastSuccessAt?: Date | null;
}

const statusDotColors: Record<string, string> = {
  healthy: 'bg-success',
  attention: 'bg-warning',
  critical: 'bg-danger',
  inactive: 'bg-content-tertiary',
};

const packActivationRoutes: Record<string, string> = {
  'pr-health': '/onboarding?pack=pr-health',
  'cost-guard': '/onboarding?pack=cost-guard',
  'deploy-safety': '/onboarding?pack=deploy-safety',
};

export function ProtectionScore({
  score,
  zones,
  totalPacks,
  activePacks,
  loading,
  lastSuccessAt,
}: ProtectionScoreProps) {
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const hasAnimated = useRef(false);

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

  const isSinglePack = activePacks === 1;
  const activePack = isSinglePack ? zones.find((z) => z.activated) : null;
  const inactivePacks = zones.filter((z) => !z.activated);

  return (
    <>
      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 20 }}
        className={cn(
          'rounded-xl border border-edge bg-surface-secondary p-5 transition-shadow',
          score >= 80 && 'glow-accent',
        )}
      >
        <div className="flex items-center gap-6">
          <button
            onClick={() => setBreakdownOpen(true)}
            className="shrink-0 cursor-pointer"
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
            {isSinglePack && activePack ? (
              <>
                <p className="text-sm font-semibold text-content-primary">
                  {activePack.label}: <span className="capitalize">{activePack.healthStatus}</span>
                </p>
                <p className="text-xs text-content-tertiary mt-0.5">
                  Protection Score:{' '}
                  {shouldAnimate ? (
                    <GSAPCounter target={score} duration={1.5} suffix="%" />
                  ) : (
                    `${score}%`
                  )}
                </p>
              </>
            ) : (
              <>
                <div className="flex items-center gap-1.5">
                  <p className="text-sm font-semibold text-content-primary">Protection Score</p>
                  <ContextualInfo
                    tooltipKey="score"
                    content="Your score reflects how much of your available protection is active. Enable more packs to increase it."
                  />
                </div>
                <div className="flex items-center gap-3 mt-1.5 flex-wrap">
                  {zones.map((zone) => (
                    <div key={zone.category} className="flex items-center gap-1.5">
                      <div
                        className={cn(
                          'h-2 w-2 rounded-full',
                          zone.activated
                            ? statusDotColors[zone.healthStatus] ?? 'bg-content-tertiary'
                            : 'bg-content-tertiary',
                        )}
                      />
                      <span className="text-xs text-content-secondary">
                        {zone.label}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}

            {inactivePacks.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                {inactivePacks.map((pack) => (
                  <Link
                    key={pack.packId}
                    href={packActivationRoutes[pack.packId] ?? '/onboarding'}
                    className="text-xs text-accent hover:text-accent-muted transition-colors"
                  >
                    Enable {pack.label} (+{Math.round(100 / totalPacks)} pts)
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
        zones={zones}
        totalPacks={totalPacks}
      />
    </>
  );
}
