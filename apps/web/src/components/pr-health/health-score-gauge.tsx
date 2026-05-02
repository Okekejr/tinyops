'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { getScoreLabel, getScoreColor } from '@/lib/pr-health';

interface HealthScoreGaugeProps {
  score: number;
  size?: 'sm' | 'md' | 'lg';
}

const sizes = { sm: 48, md: 80, lg: 120 };
const strokeWidths = { sm: 4, md: 6, lg: 8 };
const fontSizes = { sm: 'text-xs', md: 'text-lg', lg: 'text-2xl' };

export function HealthScoreGauge({ score, size = 'md' }: HealthScoreGaugeProps) {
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
        </svg>
        <span className={`absolute inset-0 flex items-center justify-center ${fontSizes[size]} font-bold font-mono tabular-nums tracking-tight ${color}`}>
          {displayScore}
        </span>
      </div>
      {size !== 'sm' && (
        <span className={`text-2xs font-medium ${color}`}>{label}</span>
      )}
    </div>
  );
}
