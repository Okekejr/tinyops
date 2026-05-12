'use client';

import { useRef, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/format-relative-time';

interface UptimeBarProps {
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

export function UptimeBar({ provider, segments, uptimePercent, lastIncidentAt }: UptimeBarProps) {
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
