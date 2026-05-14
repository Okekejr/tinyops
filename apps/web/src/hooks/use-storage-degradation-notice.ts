'use client';

import { toast } from 'sonner';
import { safeLocalStorage } from '@/lib/safe-storage';

let notified = false;

export function notifyStorageDegradation() {
  if (notified) return;
  if (!safeLocalStorage.isAvailable()) {
    notified = true;
    toast('Your settings will reset when you close this tab', {
      duration: 3000,
      id: 'storage-degradation',
    });
  }
}
