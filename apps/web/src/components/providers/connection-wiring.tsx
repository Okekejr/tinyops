'use client';

import { useEffect } from 'react';
import { setConnectionListener } from '@/lib/api-client';
import { useConnectionStatus } from './connection-status-provider';

export function ConnectionWiring() {
  const { recordSuccess, recordFailure } = useConnectionStatus();

  useEffect(() => {
    setConnectionListener({ onSuccess: recordSuccess, onFailure: recordFailure });
    return () => setConnectionListener(null);
  }, [recordSuccess, recordFailure]);

  return null;
}
