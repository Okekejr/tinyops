'use client';

import { useState, useEffect, useRef } from 'react';

interface CountdownTimerProps {
  durationMs: number;
  onComplete: () => void;
}

export function CountdownTimer({ durationMs, onComplete }: CountdownTimerProps) {
  const endTimeRef = useRef(Date.now() + durationMs);
  const [remaining, setRemaining] = useState(durationMs);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    endTimeRef.current = Date.now() + durationMs;
    completedRef.current = false;
  }, [durationMs]);

  useEffect(() => {
    function recalculate() {
      const left = Math.max(0, endTimeRef.current - Date.now());
      setRemaining(left);
      if (left === 0 && !completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current();
      }
    }

    const interval = setInterval(recalculate, 1000);

    function handleVisibility() {
      if (document.visibilityState === 'visible') recalculate();
    }
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const totalSeconds = Math.ceil(remaining / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return (
    <p
      className="font-mono text-base sm:text-lg text-content-primary"
      aria-label={`Retry available in ${minutes} minutes and ${seconds} seconds`}
    >
      {minutes}:{seconds.toString().padStart(2, '0')}
    </p>
  );
}
