'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
import { getScoreLabel, getScoreColor } from '@/lib/pr-health';
import type { StallLevel } from '@/hooks/use-pr-scan-polling';

interface HealthScoreGaugeProps {
  score: number;
  size?: 'sm' | 'md' | 'lg';
  scanPartial?: boolean;
  scannedCount?: number;
  totalCount?: number;
  skippedRepos?: string[];
  onRescan?: () => void;
  scanInProgress?: boolean;
  stallLevel?: StallLevel;
  scanFailed?: boolean;
}

const sizes = { sm: 48, md: 80, lg: 120 };
const strokeWidths = { sm: 4, md: 6, lg: 8 };
const fontSizes = { sm: 'text-xs', md: 'text-lg', lg: 'text-2xl' };

export function HealthScoreGauge({ score, size = 'md', scanPartial, scannedCount, totalCount, skippedRepos, onRescan, scanInProgress, stallLevel = 'none', scanFailed }: HealthScoreGaugeProps) {
  const dim = sizes[size];
  const stroke = strokeWidths[size];
  const radius = (dim - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - score / 100);
  const label = getScoreLabel(score);
  const color = getScoreColor(score);
  const shouldReduceMotion = useReducedMotion();

  const [displayScore, setDisplayScore] = useState(shouldReduceMotion ? score : 0);

  useEffect(() => {
    if (shouldReduceMotion) {
      setDisplayScore(score);
      return;
    }
    let frame: number;
    const start = performance.now();
    const duration = 1200;
    const animate = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayScore(Math.round(eased * score));
      if (progress < 1) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [score, shouldReduceMotion]);

  const strokeColor =
    score >= 80 ? 'rgb(var(--success))' : score >= 50 ? 'rgb(var(--warning))' : 'rgb(var(--danger))';
  const trackColor = 'rgb(var(--bg-tertiary))';

  const cx = dim / 2;
  const cy = dim / 2;
  const angle = (score / 100) * 2 * Math.PI - Math.PI / 2;
  const endX = cx + radius * Math.cos(angle);
  const endY = cy + radius * Math.sin(angle);

  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative" style={{ width: dim, height: dim }}>
        <svg width={dim} height={dim} className="-rotate-90">
          <defs>
            <filter id={`gauge-glow-${size}`}>
              <feGaussianBlur stdDeviation="2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke={trackColor}
            strokeWidth={stroke}
          />
          <motion.circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            initial={{ strokeDashoffset: shouldReduceMotion ? dashOffset : circumference }}
            animate={{ strokeDashoffset: dashOffset }}
            transition={shouldReduceMotion ? { duration: 0 } : { duration: 1.2, ease: [0.22, 1.2, 0.36, 1] }}
          />
          {score > 0 && !shouldReduceMotion && (
            <motion.circle
              cx={endX}
              cy={endY}
              r={stroke / 2 + 1}
              fill={strokeColor}
              filter={`url(#gauge-glow-${size})`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.8, duration: 0.4 }}
            />
          )}
          {scanInProgress && !shouldReduceMotion && (
            <motion.circle
              cx={cx}
              cy={cy}
              r={radius + 6}
              fill="none"
              stroke={
                stallLevel === 'stuck' ? 'rgb(var(--danger))' :
                stallLevel === 'stalled' ? 'rgb(var(--warning))' :
                'rgb(var(--accent-base))'
              }
              strokeWidth={1}
              style={{ transformOrigin: `${cx}px ${cy}px` }}
              initial={{ opacity: 0.4, scale: 1 }}
              animate={{
                scale: [1, 1.15, 1],
                opacity: [0.4, 0.15, 0.4],
              }}
              transition={{
                duration: stallLevel === 'stalled' ? 4 : 2.5,
                repeat: Infinity,
                ease: "easeInOut",
              }}
            />
          )}
          {scanInProgress && shouldReduceMotion && (
            <circle
              cx={cx}
              cy={cy}
              r={radius + 6}
              fill="none"
              stroke={
                stallLevel === 'stuck' ? 'rgb(var(--danger))' :
                stallLevel === 'stalled' ? 'rgb(var(--warning))' :
                'rgb(var(--accent-base))'
              }
              strokeWidth={1}
              opacity={0.3}
            />
          )}
          {scanFailed && (
            <g>
              <circle cx={cx + radius - 4} cy={cy - radius + 4} r={4} fill="rgb(var(--danger))" />
              <title>Last scan incomplete</title>
            </g>
          )}
        </svg>
        <span className={`absolute inset-0 flex items-center justify-center ${fontSizes[size]} font-bold font-mono tabular-nums tracking-tight ${color}`}>
          {displayScore}
        </span>
      </div>
      {size !== 'sm' && (
        <span className={`text-2xs font-medium ${color}`}>{label}</span>
      )}
      {scanPartial && (
        <div
          role="status"
          aria-live="polite"
          aria-label="Partial scan result"
          className="flex items-center gap-1.5 text-xs text-warning mt-1"
        >
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          <span>Based on {scannedCount ?? '?'}/{totalCount ?? '?'} repos</span>
          {onRescan && (
            <button onClick={onRescan} className="text-xs font-medium text-warning hover:text-warning/80">
              Rescan
            </button>
          )}
          {skippedRepos && skippedRepos.length > 0 && (
            <Tooltip content={`Could not scan: ${skippedRepos.join(', ')}`}>
              <span className="text-2xs text-content-tertiary cursor-help underline decoration-dotted">
                which?
              </span>
            </Tooltip>
          )}
        </div>
      )}
    </div>
  );
}
