'use client';

import { useRef, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/format-relative-time';

// --- Canvas-based UptimeBar for health-detail (30-day segments from API) ---

interface UptimeBarSegmentProps {
  provider: string;
  segments: Array<'healthy' | 'degraded' | 'unknown'>;
  uptimePercent: number;
  lastIncidentAt: string | null;
}

const SEGMENT_COLORS: Record<string, string> = {
  healthy: '#34d399',
  degraded: '#f59e0b',
  unknown: 'rgba(255,255,255,0.06)',
};

export function UptimeBar({ provider, segments, uptimePercent, lastIncidentAt }: UptimeBarSegmentProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<{ x: number; text: string } | null>(null);
  const animatedRef = useRef(false);
  const counterRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const segWidth = width / segments.length;

    for (let i = 0; i < segments.length; i++) {
      ctx.fillStyle = SEGMENT_COLORS[segments[i]];
      ctx.beginPath();
      ctx.roundRect(i * segWidth, 0, Math.max(segWidth - 0.5, 1), height, 1);
      ctx.fill();
    }
  }, [segments]);

  useEffect(() => {
    if (animatedRef.current) return;
    animatedRef.current = true;
    const el = counterRef.current;
    if (!el) return;
    const end = uptimePercent;
    const duration = 800;
    const startTime = performance.now();
    function animate(now: number) {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      el!.textContent = `${(end * eased).toFixed(1)}%`;
      if (progress < 1) requestAnimationFrame(animate);
    }
    requestAnimationFrame(animate);
  }, [uptimePercent]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const segIndex = Math.floor((x / rect.width) * segments.length);
    if (segIndex < 0 || segIndex >= segments.length) { setTooltip(null); return; }

    const daysAgo = Math.floor((segments.length - segIndex) * 4 / 24);
    const status = segments[segIndex];
    const label = status === 'healthy' ? 'Connected' : status === 'degraded' ? 'Disconnected' : 'No data';
    setTooltip({ x: e.clientX - rect.left, text: `${daysAgo}d ago — ${label}` });
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs text-content-secondary capitalize">{provider}</span>
        <span ref={counterRef} className="text-xs font-mono text-content-tertiary">
          {uptimePercent.toFixed(1)}%
        </span>
      </div>
      <div
        ref={containerRef}
        className="relative"
        role="group"
        aria-label={`30-day uptime: ${uptimePercent}%. Last incident: ${lastIncidentAt ? formatRelativeTime(lastIncidentAt) : 'none'}`}
      >
        <canvas
          ref={canvasRef}
          className="w-full h-3 rounded-sm"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setTooltip(null)}
        />
        {tooltip && (
          <div
            className="absolute -top-8 px-2 py-1 rounded bg-surface-elevated border border-edge text-2xs text-content-secondary whitespace-nowrap pointer-events-none"
            style={{ left: Math.min(tooltip.x, (containerRef.current?.clientWidth ?? 200) - 100) }}
          >
            {tooltip.text}
          </div>
        )}
      </div>
      <p className="text-2xs text-content-tertiary">
        {lastIncidentAt
          ? `Last incident: ${formatRelativeTime(lastIncidentAt)}`
          : 'No incidents recorded'}
      </p>
    </div>
  );
}

// --- Incident-based UptimeBar for observability-dashboard (30-day bars from incidents) ---

export interface Incident {
  provider: string;
  fromHealthy: boolean;
  toHealthy: boolean;
  createdAt: string;
  trigger: string;
}

interface UptimeBarIncidentProps {
  incidents: Incident[];
}

function getDayStatus(date: Date, incidents: Incident[]): 'healthy' | 'partial' | 'down' | 'no-data' {
  const dayStart = new Date(date);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const dayIncidents = incidents.filter((i) => {
    const t = new Date(i.createdAt).getTime();
    return t >= dayStart.getTime() && t < dayEnd.getTime();
  });

  if (dayIncidents.length === 0) return 'healthy';

  const unhealthyTransitions = dayIncidents.filter(i => !i.toHealthy);
  if (unhealthyTransitions.length === 0) return 'healthy';

  const recoveries = dayIncidents.filter(i => i.toHealthy);
  if (recoveries.length > 0) return 'partial';
  return 'down';
}

const STATUS_COLORS = {
  healthy: 'bg-success',
  partial: 'bg-warning',
  down: 'bg-danger',
  'no-data': 'bg-surface-tertiary',
};

export function UptimeBarIncident({ incidents }: UptimeBarIncidentProps) {
  const days: Array<{ date: Date; status: string }> = [];
  for (let i = 29; i >= 0; i--) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    days.push({ date, status: getDayStatus(date, incidents) });
  }

  const prefersReducedMotion = typeof window !== 'undefined'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  return (
    <div className="flex gap-[2px] items-end overflow-x-auto sm:overflow-visible" role="img" aria-label="30-day uptime history">
      {days.map((day, i) => {
        const dateLabel = day.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        const statusLabel = day.status === 'healthy' ? '100% uptime'
          : day.status === 'partial' ? 'Partial downtime'
          : day.status === 'down' ? 'Downtime'
          : 'No data';

        return (
          <motion.div
            key={i}
            className={cn('min-w-[8px] sm:w-full h-5 rounded-sm', STATUS_COLORS[day.status as keyof typeof STATUS_COLORS])}
            initial={prefersReducedMotion ? false : { scaleY: 0 }}
            animate={{ scaleY: 1 }}
            transition={prefersReducedMotion ? undefined : { delay: i * 0.02, duration: 0.3 }}
            style={{ transformOrigin: 'bottom' }}
            aria-label={`${dateLabel}: ${statusLabel}`}
            title={`${dateLabel}: ${statusLabel}`}
          />
        );
      })}
    </div>
  );
}
