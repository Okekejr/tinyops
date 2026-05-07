'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

export function ErrorBlockedBanner() {
  const [blockedCount, setBlockedCount] = useState(0);

  useEffect(() => {
    const check = () => {
      apiClient.getOrgErrorBlockedCount()
        .then(r => setBlockedCount(r.blockedCount))
        .catch(() => void 0); // intentional: non-critical polling, suppress silently
    };
    check();
    const interval = setInterval(check, 60_000);
    return () => clearInterval(interval);
  }, []);

  if (blockedCount === 0) return null;

  return (
    <div className="bg-danger/10 border-b border-danger/20 px-4 py-2 text-sm text-danger flex items-center justify-between">
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span>{blockedCount} PR{blockedCount > 1 ? 's' : ''} blocked by evaluation errors</span>
      </div>
      <Link href="/policies?filter=attention" className="text-2xs font-medium underline hover:no-underline">
        Review policies
      </Link>
    </div>
  );
}
