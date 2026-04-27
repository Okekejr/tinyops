'use client';

import { motion } from 'framer-motion';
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

  const [displayScore, setDisplayScore] = useState(0);

  useEffect(() => {
    let frame: number;
    const start = performance.now();
    const duration = 800;
    const animate = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayScore(Math.round(eased * score));
      if (progress < 1) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [score]);

  const strokeColor =
    score >= 80 ? 'rgb(var(--success))' : score >= 50 ? 'rgb(var(--warning))' : 'rgb(var(--danger))';
  const trackColor = 'rgb(var(--bg-tertiary))';

  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative" style={{ width: dim, height: dim }}>
        <svg width={dim} height={dim} className="-rotate-90">
          <circle
            cx={dim / 2}
            cy={dim / 2}
            r={radius}
            fill="none"
            stroke={trackColor}
            strokeWidth={stroke}
          />
          <motion.circle
            cx={dim / 2}
            cy={dim / 2}
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            initial={{ strokeDashoffset: circumference }}
            animate={{ strokeDashoffset: dashOffset }}
            transition={{ duration: 0.8, ease: 'easeOut' }}
          />
        </svg>
        <span className={`absolute inset-0 flex items-center justify-center ${fontSizes[size]} font-bold font-mono ${color}`}>
          {displayScore}
        </span>
      </div>
      {size !== 'sm' && (
        <span className={`text-2xs font-medium ${color}`}>{label}</span>
      )}
    </div>
  );
}
