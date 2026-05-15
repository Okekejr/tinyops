'use client';

import { useState, useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useConnectionStatus } from '@/components/providers/connection-status-provider';
import { cn } from '@/lib/utils';

export function HeartbeatBar() {
  const { status } = useConnectionStatus();
  const reducedMotion = useReducedMotion();
  const [fetchActive, setFetchActive] = useState(false);
  const fetchCountRef = useRef(0);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const [showBar, setShowBar] = useState(false);

  useEffect(() => {
    const handleStart = () => {
      fetchCountRef.current++;
      setFetchActive(true);
      setShowBar(true);
      clearTimeout(holdTimerRef.current);
    };
    const handleEnd = () => {
      fetchCountRef.current--;
      if (fetchCountRef.current <= 0) {
        fetchCountRef.current = 0;
        setFetchActive(false);
        holdTimerRef.current = setTimeout(() => setShowBar(false), 400);
      }
    };
    const handleStaleReturn = () => {
      setShowBar(true);
      clearTimeout(holdTimerRef.current);
    };
    window.addEventListener('poll-fetch-start', handleStart);
    window.addEventListener('poll-fetch-end', handleEnd);
    window.addEventListener('poll-stale-return', handleStaleReturn);
    return () => {
      window.removeEventListener('poll-fetch-start', handleStart);
      window.removeEventListener('poll-fetch-end', handleEnd);
      window.removeEventListener('poll-stale-return', handleStaleReturn);
      clearTimeout(holdTimerRef.current);
    };
  }, []);

  const state = fetchActive || showBar
    ? 'fetching'
    : status === 'degraded' ? 'degraded'
    : status === 'disconnected' ? 'disconnected'
    : 'idle';

  return (
    <div
      className="h-[2px] w-full relative overflow-hidden"
      role="status"
      aria-label={
        state === 'fetching' ? 'Refreshing data' :
        state === 'degraded' ? 'Connection unstable' :
        state === 'disconnected' ? 'Connection lost' :
        'Connected'
      }
    >
      <div
        className={cn(
          'absolute inset-0 h-full origin-left',
          reducedMotion
            ? 'transition-opacity duration-200 scale-x-100'
            : 'transition-[transform,opacity] duration-200 ease-out',
          !reducedMotion && state === 'idle' && 'opacity-0 scale-x-0',
          !reducedMotion && state === 'fetching' && 'opacity-100 scale-x-100',
          !reducedMotion && state === 'degraded' && 'opacity-100 scale-x-[0.4]',
          !reducedMotion && state === 'disconnected' && 'opacity-100 scale-x-100',
          reducedMotion && state === 'idle' && 'opacity-0',
          reducedMotion && state !== 'idle' && 'opacity-100',
        )}
        style={{
          background: state === 'disconnected'
            ? 'rgb(var(--danger-base))'
            : state === 'degraded'
              ? 'rgb(var(--warning-base))'
              : 'linear-gradient(90deg, transparent, rgb(var(--accent-base)), transparent)',
          ...(state === 'idle' && !reducedMotion ? { transition: 'opacity 500ms ease-out, transform 500ms ease-out' } : {}),
        }}
      />
      {state === 'degraded' && !reducedMotion && (
        <div
          className="absolute inset-0 h-full origin-left scale-x-[0.4] animate-[heartbeat-pulse_3s_ease-in-out_infinite]"
          style={{ background: 'rgb(var(--warning-base))' }}
        />
      )}
    </div>
  );
}
