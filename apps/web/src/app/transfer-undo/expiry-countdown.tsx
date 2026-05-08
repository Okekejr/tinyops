'use client';

import { useState, useEffect, useRef } from 'react';

interface ExpiryCountdownProps {
  expiresAt: string;
  onExpire: () => void;
}

export function ExpiryCountdown({ expiresAt, onExpire }: ExpiryCountdownProps) {
  const expiresAtMs = new Date(expiresAt).getTime();
  const expiredRef = useRef(false);

  const [remaining, setRemaining] = useState(() => Math.max(0, expiresAtMs - Date.now()));

  useEffect(() => {
    function recalculate() {
      const left = Math.max(0, expiresAtMs - Date.now());
      setRemaining(left);
      if (left === 0 && !expiredRef.current) {
        expiredRef.current = true;
        onExpire();
      }
    }

    const interval = setInterval(recalculate, 60_000);

    function handleVisibility() {
      if (document.visibilityState === 'visible') recalculate();
    }
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [expiresAtMs, onExpire]);

  if (remaining <= 0) {
    return <span className="text-content-secondary font-medium">Expired</span>;
  }

  const totalMinutes = Math.ceil(remaining / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours >= 4) {
    return <span className="text-content-secondary font-medium">Available for 24 hours from the transfer</span>;
  }

  const display = hours > 0 ? `${hours}h ${minutes}m` : minutes > 0 ? `${minutes}m` : '< 1m';

  return (
    <span className="text-content-secondary font-medium">
      Expires in {display}
    </span>
  );
}
