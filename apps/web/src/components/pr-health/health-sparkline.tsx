'use client';

import { useId } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

interface HealthSparklineProps {
  data: number[];
  currentValue: number;
  delta: number;
  height?: number;
}

export function HealthSparkline({ data, currentValue, delta, height = 80 }: HealthSparklineProps) {
  const gradientId = useId();
  const prefersReducedMotion = useReducedMotion();

  if (data.length < 2) {
    return (
      <div className="flex items-center justify-center text-xs text-content-tertiary" style={{ height }}>
        Not enough data yet
      </div>
    );
  }

  const width = 280;
  const padding = 4;
  const chartWidth = width - padding * 2;
  const chartHeight = height - padding * 2;

  const min = Math.min(...data) - 5;
  const max = Math.max(...data) + 5;
  const range = max - min || 1;

  const points = data.map((v, i) => ({
    x: padding + (i / (data.length - 1)) * chartWidth,
    y: padding + chartHeight - ((v - min) / range) * chartHeight,
  }));

  const pathD = points
    .map((p, i) => {
      if (i === 0) return `M ${p.x} ${p.y}`;
      const prev = points[i - 1];
      const cpx1 = prev.x + (p.x - prev.x) / 3;
      const cpx2 = prev.x + (2 * (p.x - prev.x)) / 3;
      return `C ${cpx1} ${prev.y}, ${cpx2} ${p.y}, ${p.x} ${p.y}`;
    })
    .join(' ');

  const fillD = `${pathD} L ${points[points.length - 1].x} ${padding + chartHeight} L ${points[0].x} ${padding + chartHeight} Z`;

  const totalLength = 500;

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ height }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgb(var(--accent))" stopOpacity="0.15" />
            <stop offset="100%" stopColor="rgb(var(--accent))" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={fillD} fill={`url(#${gradientId})`} />
        <motion.path
          d={pathD}
          fill="none"
          stroke="rgb(var(--accent))"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeDasharray={totalLength}
          initial={{ strokeDashoffset: prefersReducedMotion ? 0 : totalLength }}
          animate={{ strokeDashoffset: 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.6, ease: 'easeOut' }}
        />
      </svg>
      <div className="flex items-baseline gap-2 mt-1">
        <span className="text-lg font-semibold font-mono text-content-primary">{currentValue}</span>
        <span className={`text-xs ${delta >= 0 ? 'text-success' : 'text-danger'}`}>
          {delta >= 0 ? '▲' : '▼'} {Math.abs(delta)} from start
        </span>
      </div>
    </div>
  );
}
