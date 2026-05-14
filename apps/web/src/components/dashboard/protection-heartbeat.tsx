'use client';

import { useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { StatusPulse } from '@/components/ui/status-pulse';

export interface HeartbeatEvent {
  timestamp: string;
  type: 'success' | 'warning' | 'failure' | 'eval_failure';
}

interface ProtectionHeartbeatProps {
  events: HeartbeatEvent[];
  loading?: boolean;
}

const TYPE_COLORS = {
  success: 'rgb(var(--emerald-3))',
  warning: 'rgb(var(--amber-3))',
  failure: 'rgb(var(--red-3))',
  eval_failure: 'rgb(var(--purple-3, 147 51 234))',
} as const;

export function ProtectionHeartbeat({ events, loading }: ProtectionHeartbeatProps) {
  const canvasRef = useRef<SVGSVGElement>(null);
  const reducedMotion = useReducedMotion();

  if (loading) {
    return (
      <div className="flex items-center gap-2">
        <div className="h-2 w-2 rounded-full bg-content-tertiary/30 animate-pulse" />
        <div className="h-3 w-24 rounded bg-content-tertiary/10 animate-shimmer" />
      </div>
    );
  }

  if (reducedMotion) {
    return <StatusPulse status="active" label="Monitoring active" />;
  }

  if (events.length === 0) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="flex items-center gap-2">
          <div className="h-px w-16 bg-success/30" />
          <StatusPulse status="active" />
          <span className="text-2xs text-content-tertiary">Monitoring active. Activity will appear here.</span>
          <div className="h-px w-16 bg-success/30" />
        </div>
      </div>
    );
  }

  const width = 600;
  const height = 40;
  const padding = 4;
  const baseY = height / 2;

  const points = events.slice(-50).map((e, i, arr) => {
    const x = padding + (i / Math.max(arr.length - 1, 1)) * (width - padding * 2);
    const spikeHeight = e.type === 'failure' ? 14 : e.type === 'warning' ? 8 : 4;
    const y = baseY - spikeHeight;
    return { x, y, type: e.type };
  });

  const pathD = points
    .map((p, i) => {
      if (i === 0) return `M ${p.x} ${baseY} L ${p.x} ${p.y}`;
      const prevX = points[i - 1].x;
      const midX = prevX + (p.x - prevX) * 0.7;
      return `L ${midX} ${baseY} L ${p.x} ${p.y}`;
    })
    .join(' ') + ` L ${points[points.length - 1].x} ${baseY}`;

  return (
    <svg
      ref={canvasRef}
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-full"
      preserveAspectRatio="none"
      role="img"
      aria-label={`Protection activity: ${events.length} events. ${events.filter(e => e.type === 'failure').length} failures, ${events.filter(e => e.type === 'warning').length} warnings.`}
    >
      <line x1={0} y1={baseY} x2={width} y2={baseY} stroke="rgb(var(--emerald-3))" strokeWidth={0.5} opacity={0.2} />
      <path d={pathD} fill="none" stroke="rgb(var(--emerald-3))" strokeWidth={1.5} opacity={0.6} />
      {points.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={2} fill={TYPE_COLORS[p.type]} opacity={0.8} />
      ))}
    </svg>
  );
}
