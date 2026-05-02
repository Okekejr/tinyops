'use client';

import { useState, useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

export function ReadingProgress() {
  const [progress, setProgress] = useState(0);
  const [completed, setCompleted] = useState(false);
  const rafRef = useRef<number>();

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) return;

    function update() {
      const scrollTop = window.scrollY;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      if (docHeight <= 0) return;
      const pct = Math.min((scrollTop / docHeight) * 100, 100);
      setProgress(pct);
      if (pct >= 100 && !completed) setCompleted(true);
    }

    function onScroll() {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(update);
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    update();
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [completed]);

  return (
    <div
      className={cn('reading-progress fixed top-0 left-0 right-0 z-[51] h-[2px] pointer-events-none')}
      role="progressbar"
      aria-valuenow={Math.round(progress)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="Reading progress"
    >
      <div
        className={cn(
          'h-full bg-gradient-to-r from-accent/0 via-accent to-accent/60 transition-[width] duration-100',
          completed && 'animate-pulse-subtle [animation-iteration-count:1]',
        )}
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}
