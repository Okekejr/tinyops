'use client';

import { useState, useEffect } from 'react';
import { X } from 'lucide-react';

export function ConnectionBanner() {
  const [offline, setOffline] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setOffline(!navigator.onLine);
    const goOffline = () => { setOffline(true); setDismissed(false); };
    const goOnline = () => setOffline(false);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  if (!offline || dismissed) return null;

  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 px-4 py-2 bg-warning/10 border-b border-warning/20">
      <div className="h-1.5 w-1.5 rounded-full bg-warning" />
      <span className="text-2xs text-content-secondary">
        No internet connection — changes won&apos;t save until reconnected
      </span>
      <button
        onClick={() => setDismissed(true)}
        className="ml-2 text-content-tertiary hover:text-content-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded p-0.5"
        aria-label="Dismiss"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}
