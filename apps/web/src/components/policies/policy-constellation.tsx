'use client';

import { useMemo } from 'react';
import { useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';
import type { Policy } from '@tinyops/shared';
import type { HealthState } from '@/lib/policy-health';

interface PolicyConstellationProps {
  policies: Policy[];
  healthMap: Map<string, HealthState>;
  className?: string;
}

const HEALTH_COLORS: Record<string, string> = {
  'healthy': 'rgb(var(--emerald-4))',
  'erroring': 'rgb(var(--status-warning))',
  'auto-paused': 'rgb(var(--status-danger))',
  'awaiting': 'rgb(var(--text-tertiary))',
  'paused': 'rgb(var(--text-tertiary))',
};

const HEALTH_FILL_CLASS: Record<string, string> = {
  'healthy': 'fill-accent',
  'erroring': 'fill-warning',
  'auto-paused': 'fill-danger',
  'awaiting': 'fill-content-tertiary',
  'paused': 'fill-content-tertiary',
};

function seededRandom(seed: number): number {
  const x = Math.sin(seed * 9301 + 49297) * 49297;
  return x - Math.floor(x);
}

export function PolicyConstellation({ policies, healthMap, className }: PolicyConstellationProps) {
  const reducedMotion = useReducedMotion();
  const activePolicies = policies.filter((p) => p.isActive);

  const dots = useMemo(() => {
    return activePolicies.map((policy, i) => {
      const health = healthMap.get(policy.id);
      const level = health?.level ?? 'awaiting';
      const yOffset = seededRandom(i + 1) * 14 + 3;
      const isRecent = policy.lastEvaluatedAt &&
        (Date.now() - new Date(policy.lastEvaluatedAt).getTime()) < 60_000;

      return {
        id: policy.id,
        name: policy.name,
        level,
        x: i * 12 + 6,
        y: yOffset,
        isRecent: !!isRecent,
        label: health?.label ?? 'Unknown',
      };
    });
  }, [activePolicies, healthMap]);

  if (dots.length === 0) return null;

  const svgWidth = Math.max(dots.length * 12 + 6, 24);
  const svgHeight = 20;

  return (
    <div className={cn('flex items-center', className)} aria-hidden="true">
      <svg
        width={svgWidth}
        height={svgHeight}
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        className="shrink-0"
      >
        {dots.map((dot) => (
          <Tooltip key={dot.id} content={`${dot.name}: ${dot.label}`}>
            <g>
              {/* Pulse ring for recently evaluated */}
              {dot.isRecent && !reducedMotion && (
                <circle
                  cx={dot.x}
                  cy={dot.y}
                  r={3}
                  className={HEALTH_FILL_CLASS[dot.level] ?? 'fill-content-tertiary'}
                  opacity={0}
                >
                  <animate
                    attributeName="r"
                    values="3;5;3"
                    dur="0.6s"
                    begin="0s"
                    repeatCount="1"
                  />
                  <animate
                    attributeName="opacity"
                    values="0.6;0.2;0"
                    dur="0.6s"
                    begin="0s"
                    repeatCount="1"
                  />
                </circle>
              )}
              {/* Main dot */}
              <circle
                cx={dot.x}
                cy={dot.y}
                r={3}
                className={HEALTH_FILL_CLASS[dot.level] ?? 'fill-content-tertiary'}
                opacity={dot.isRecent ? 1 : 0.7}
              />
            </g>
          </Tooltip>
        ))}
      </svg>
    </div>
  );
}
