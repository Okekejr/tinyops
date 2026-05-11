'use client';

import { useEffect, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { apiClient } from '@/lib/api-client';

const RADIUS = 36;
const STROKE_WIDTH = 6;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const CENTER = RADIUS + STROKE_WIDTH;
const SIZE = CENTER * 2;

function getState(percentage: number): 'normal' | 'warning' | 'danger' {
  if (percentage > 0.85) return 'danger';
  if (percentage > 0.6) return 'warning';
  return 'normal';
}

function getArcColor(state: 'normal' | 'warning' | 'danger'): string {
  switch (state) {
    case 'danger': return 'stroke-status-danger';
    case 'warning': return 'stroke-status-warning';
    default: return 'stroke-accent';
  }
}

function getGlowClass(state: 'normal' | 'warning' | 'danger', prefersReducedMotion: boolean | null): string {
  if (prefersReducedMotion) return '';
  switch (state) {
    case 'danger': return 'drop-shadow-[0_0_12px_rgb(var(--status-danger)/0.25)]';
    case 'warning': return 'drop-shadow-[0_0_12px_rgb(var(--status-warning)/0.12)]';
    default: return '';
  }
}

export function PolicyRateLimitGauge() {
  const prefersReducedMotion = useReducedMotion();
  const [status, setStatus] = useState<{ current: number; limit: number; resetsInMs: number; mode: string } | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [error, setError] = useState(false);

  useEffect(() => {
    let mounted = true;
    const poll = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const data = await apiClient.getPolicyWebhookRateLimitStatus();
        if (mounted) {
          setStatus(data);
          setCountdown(Math.ceil(data.resetsInMs / 1000));
          setError(false);
        }
      } catch {
        if (mounted) setError(true);
      }
    };
    poll();
    const interval = setInterval(poll, 30_000);
    const handleVisibility = () => { if (!document.hidden) poll(); };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => { mounted = false; clearInterval(interval); document.removeEventListener('visibilitychange', handleVisibility); };
  }, []);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setInterval(() => {
      setCountdown((c) => Math.max(0, c - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [countdown]);

  if (!status && error) {
    return (
      <div className="flex items-center justify-center my-6" role="status" aria-label="Unable to load rate limit status">
        <span className="text-2xs text-content-tertiary">Rate limit status unavailable</span>
      </div>
    );
  }

  if (!status) return null;

  const percentage = status.limit > 0 ? status.current / status.limit : 0;
  const state = getState(percentage);
  const isDegraded = status.mode === 'memory-fallback';
  const offset = CIRCUMFERENCE * (1 - Math.min(percentage, 1));

  const thresholdLabel = state === 'danger'
    ? ', approaching limit'
    : state === 'warning'
      ? ', elevated usage'
      : '';

  return (
    <div className="flex flex-col items-center gap-2 my-6">
      <div
        role="meter"
        aria-valuenow={status.current}
        aria-valuemin={0}
        aria-valuemax={status.limit}
        aria-label={`Webhook rate limit: ${Math.round(percentage * 100)}% used${thresholdLabel}`}
        className="relative"
      >
        <svg
          aria-hidden="true"
          width={SIZE}
          height={SIZE}
          className={getGlowClass(state, prefersReducedMotion)}
        >
          <circle
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            fill="none"
            strokeWidth={STROKE_WIDTH}
            className="stroke-surface-tertiary"
          />
          <circle
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            fill="none"
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={offset}
            className={`${getArcColor(state)} ${!prefersReducedMotion ? 'transition-all duration-500' : ''}`}
            style={{
              transform: 'rotate(-90deg)',
              transformOrigin: 'center',
              ...(isDegraded ? { strokeDasharray: '4 4' } : {}),
            }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-mono text-xs text-content-primary">
            {Math.round(percentage * 100)}%
          </span>
        </div>
      </div>
      <span className="font-mono text-xs text-content-secondary">
        {status.current}/{status.limit} per min
      </span>
      {countdown > 0 && (
        <span className="font-mono text-2xs text-content-tertiary" aria-live="polite" aria-atomic="true">
          Resets in {countdown}s
        </span>
      )}
      {isDegraded && (
        <span className="text-2xs text-content-tertiary italic">
          Exact usage unavailable. Limit is still enforced.
        </span>
      )}
    </div>
  );
}
