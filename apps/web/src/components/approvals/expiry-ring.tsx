'use client';

import { useState, useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface ExpiryRingProps {
  expiresAt: string;
  totalMs?: number;
  className?: string;
}

function formatCompactTime(ms: number): string {
  if (ms <= 0) return '0';
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 24) return `${Math.floor(hours / 24)}d`;
  if (hours > 0) return `${hours}h`;
  return `${Math.ceil(ms / 60_000)}m`;
}

function formatFullTime(ms: number): string {
  if (ms <= 0) return 'Expired';
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return `Expires in ${days} day${days !== 1 ? 's' : ''}, ${hours % 24} hours`;
  }
  if (hours > 0) return `Expires in ${hours} hour${hours !== 1 ? 's' : ''}`;
  return `Expires in ${Math.ceil(ms / 60_000)} minutes`;
}

export function ExpiryRing({ expiresAt, totalMs = 72 * 60 * 60 * 1000, className }: ExpiryRingProps) {
  const prefersReducedMotion = useReducedMotion();
  const [now, setNow] = useState(Date.now());

  const timerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    const tick = () => {
      setNow(Date.now());
      const r = new Date(expiresAt).getTime() - Date.now();
      const minutesLeft = r / 60_000;
      const nextInterval = minutesLeft < 5 ? 1000 : minutesLeft < 60 ? 10_000 : 60_000;
      timerRef.current = setTimeout(tick, nextInterval);
    };
    const r = new Date(expiresAt).getTime() - Date.now();
    const minutesLeft = r / 60_000;
    timerRef.current = setTimeout(tick, minutesLeft < 5 ? 1000 : minutesLeft < 60 ? 10_000 : 60_000);
    return () => clearTimeout(timerRef.current);
  }, [expiresAt]);

  const remaining = new Date(expiresAt).getTime() - now;
  const progress = Math.max(0, Math.min(1, remaining / totalMs));

  const color = progress > 0.5
    ? 'stroke-emerald-500/60'
    : progress > 0.15
      ? 'stroke-amber-400/80'
      : 'stroke-red-400';

  const circumference = 2 * Math.PI * 10;
  const dashOffset = circumference * (1 - progress);

  return (
    <div
      className={cn('relative h-8 w-8', className)}
      role="timer"
      aria-label={formatFullTime(remaining)}
      title={formatFullTime(remaining)}
    >
      <svg className="h-8 w-8 -rotate-90" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="none"
          className="stroke-surface-tertiary" strokeWidth="2" />
        <circle cx="12" cy="12" r="10" fill="none"
          className={cn(
            color,
            !prefersReducedMotion && 'transition-all duration-1000',
          )}
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-medium text-content-tertiary" aria-hidden="true">
        {formatCompactTime(remaining)}
      </span>
    </div>
  );
}
