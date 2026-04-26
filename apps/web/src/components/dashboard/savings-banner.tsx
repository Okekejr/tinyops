'use client';

import { useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';

interface SavingsBannerProps {
  timeSavedMin: number;
  executionCount: number;
  loading?: boolean;
}

function useAnimatedCounter(target: number, duration = 800): number {
  const [value, setValue] = useState(0);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion || target === 0) {
      setValue(target);
      return;
    }

    const start = performance.now();
    const animate = (now: number) => {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(eased * target);
      if (progress < 1) {
        rafRef.current = requestAnimationFrame(animate);
      }
    };
    rafRef.current = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(rafRef.current);
  }, [target, duration]);

  return value;
}

export function SavingsBanner({ timeSavedMin, executionCount, loading }: SavingsBannerProps) {
  const hours = timeSavedMin / 60;
  const animatedHours = useAnimatedCounter(hours);

  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-6">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-4 w-64 mt-3" />
      </div>
    );
  }

  if (executionCount === 0) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-6">
        <div className="flex items-center gap-3 text-content-tertiary">
          <Clock className="h-5 w-5" />
          <p className="text-sm">Start creating rules to see your time savings</p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-6 border-l-2 border-l-accent">
      <div className="flex items-start gap-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10">
          <Clock className="h-5 w-5 text-accent" />
        </div>
        <div>
          <p className="text-3xl font-bold font-mono text-accent">
            {animatedHours.toFixed(1)}
            <span className="text-lg ml-1">hours</span>
          </p>
          <p className="text-sm text-content-tertiary mt-1">
            Estimated time saved this period &middot; {executionCount.toLocaleString()} successful executions &times; 5 min avg
          </p>
        </div>
      </div>
    </div>
  );
}
