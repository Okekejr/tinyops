'use client';

import { useEffect, useRef } from 'react';
import { toast } from 'sonner';

interface Options {
  wasAbandoned: boolean;
  abandonReason: string | null;
  operation: 'scan' | 'switch';
  onRetry?: () => void;
}

export function useAutoRecoveryToast({ wasAbandoned, abandonReason, operation, onRetry }: Options) {
  const shownRef = useRef(false);

  useEffect(() => {
    if (!wasAbandoned || shownRef.current) return;
    shownRef.current = true;

    const opLabel = operation === 'scan' ? 'scan' : 'repo switch';
    const reason = abandonReason === 'ttl_expired'
      ? 'timed out and was automatically stopped'
      : 'was cancelled';

    toast.info(`Your stuck ${opLabel} was cleared`, {
      description: `The operation ${reason}. You can start a new one now.`,
      duration: Infinity,
      action: onRetry ? { label: 'Retry now', onClick: onRetry } : undefined,
    });
  }, [wasAbandoned, abandonReason, operation, onRetry]);
}
