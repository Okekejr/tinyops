'use client';

import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { UpgradeIntent } from './use-upgrade';

export function usePostUpgradeReturn() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (searchParams.get('status') !== 'success') return;

    const returnTo = searchParams.get('returnTo');

    let intent: UpgradeIntent | null = null;
    const raw = localStorage.getItem('tinyops_upgrade_intent');
    if (raw) {
      localStorage.removeItem('tinyops_upgrade_intent');
      try {
        const parsed = JSON.parse(raw);
        if (parsed.expiresAt > Date.now()) {
          intent = parsed;
        }
      } catch {
        // Corrupted intent — ignore
      }
    }

    const targetPath = returnTo || intent?.returnPath;
    if (!targetPath) return;

    router.push(targetPath);
  }, [router, searchParams]);
}
