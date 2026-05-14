'use client';

import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { safeLocalStorage, safeSessionStorage } from '@/lib/safe-storage';
import type { UpgradeIntent } from './use-upgrade';

function isValidIntent(v: unknown): v is UpgradeIntent & { expiresAt: number } {
  return (
    typeof v === 'object' &&
    v !== null &&
    'action' in v &&
    'returnPath' in v &&
    'expiresAt' in v &&
    typeof (v as { returnPath: unknown }).returnPath === 'string' &&
    typeof (v as { expiresAt: unknown }).expiresAt === 'number'
  );
}

export function usePostUpgradeReturn() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (searchParams.get('status') !== 'success') return;

    const returnTo = searchParams.get('returnTo');

    let intent: UpgradeIntent | null = null;
    const raw = safeLocalStorage.getItem('tinyops_upgrade_intent')
      || safeSessionStorage.getItem('tinyops_upgrade_intent');
    if (raw) {
      safeLocalStorage.removeItem('tinyops_upgrade_intent');
      safeSessionStorage.removeItem('tinyops_upgrade_intent');
      try {
        const parsed = JSON.parse(raw);
        if (isValidIntent(parsed) && parsed.expiresAt > Date.now()) {
          intent = parsed;
        }
      } catch {
        // Corrupted intent — ignore
      }
    }

    const targetPath = returnTo || intent?.returnPath;
    if (!targetPath || !targetPath.startsWith('/') || targetPath.startsWith('//')) return;

    router.push(targetPath);
  }, [router, searchParams]);
}
