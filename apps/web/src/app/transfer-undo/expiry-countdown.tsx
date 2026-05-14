'use client';

import { useState, useEffect, useRef } from 'react';

interface ExpiryCountdownProps {
  expiresAt: string;
  onExpire: () => void;
}

export function ExpiryCountdown({ expiresAt, onExpire }: ExpiryCountdownProps) {
  const expiresAtMs = new Date(expiresAt).getTime();
  const expiredRef = useRef(false);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  const [remaining, setRemaining] = useState(() => Math.max(0, expiresAtMs - Date.now()));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;

    function recalculate() {
      const left = Math.max(0, expiresAtMs - Date.now());
      setRemaining(left);
      if (left === 0 && !expiredRef.current) {
        expiredRef.current = true;
        onExpireRef.current();
        return;
      }
      const nextTick = left <= 5 * 60_000 ? 1_000 : 60_000;
      timer = setTimeout(recalculate, nextTick);
    }

    recalculate();

    function handleVisibility() {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer);
        recalculate();
      }
    }
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [expiresAtMs]);

  if (remaining <= 0) {
    return <span className="text-content-secondary font-medium">Expired</span>;
  }

  const totalMinutes = Math.ceil(remaining / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours >= 4) {
    return <span className="text-content-secondary font-medium">Available for 24 hours from the transfer</span>;
  }

  if (remaining < 60_000) {
    const seconds = Math.ceil(remaining / 1000);
    return (
      <span className="text-content-secondary font-medium">
        Expires in {seconds}s
      </span>
    );
  }

  const display = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;

  return (
    <span className="text-content-secondary font-medium">
      Expires in {display}
    </span>
  );
}
