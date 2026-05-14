'use client';

import { useState, useEffect, useRef } from 'react';
import { useReducedMotion, motion } from 'framer-motion';
import { Check, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { RetryButton } from './retry-button';

interface ApprovalRetryBannerProps {
  approval: {
    id: string;
    status: string;
    actionType: string;
    retryCount?: number;
    lastRetryAt?: string | null;
    lastError?: string | null;
    ruleSnapshot?: { name?: string } | null;
  };
  ruleName: string;
  onResolved?: () => void;
}

function actionTypeToIntegration(actionType: string): string {
  if (actionType === 'enable_production_rule') return 'GitHub';
  return 'integration';
}

export function ApprovalRetryBanner({ approval, ruleName, onResolved }: ApprovalRetryBannerProps) {
  const onResolvedRef = useRef(onResolved);
  onResolvedRef.current = onResolved;

  const [polledStatus, setPolledStatus] = useState(approval.status);
  const [polledRetryCount, setPolledRetryCount] = useState(approval.retryCount ?? 0);
  const [polledError, setPolledError] = useState(approval.lastError ?? null);
  const [isRetrying, setIsRetrying] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [shouldShake, setShouldShake] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const activeRef = useRef(true);
  const successTimerRef = useRef<NodeJS.Timeout | null>(null);

  const shouldPoll = polledStatus === 'retrying';

  useEffect(() => {
    if (!shouldPoll) return;
    activeRef.current = true;
    let failCount = 0;

    const poll = async () => {
      if (!activeRef.current) return;
      if (document.visibilityState === 'hidden') {
        setTimeout(poll, 5000);
        return;
      }
      try {
        const latest = await apiClient.getApproval(approval.id);
        if (!activeRef.current) return;
        failCount = 0;
        if (latest.status !== 'retrying') {
          setPolledStatus(latest.status);
          setPolledRetryCount(latest.retryCount ?? 0);
          setPolledError(latest.lastError ?? null);
          if (latest.status === 'approved') {
            setShowSuccess(true);
            successTimerRef.current = setTimeout(() => {
              if (activeRef.current) onResolvedRef.current?.();
            }, 2000);
          }
          return;
        }
      } catch {
        failCount++;
      }
      if (!activeRef.current) return;
      const delay = Math.min(3000 * Math.pow(2, failCount), 15000);
      setTimeout(poll, delay);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && activeRef.current) poll();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    setTimeout(poll, 3000);

    return () => {
      activeRef.current = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
    };
  }, [shouldPoll, approval.id]);

  useEffect(() => {
    const refetchOnFocus = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const latest = await apiClient.getApproval(approval.id);
        if (!activeRef.current) return;
        setPolledStatus(latest.status);
        setPolledRetryCount(latest.retryCount ?? 0);
        setPolledError(latest.lastError ?? null);
      } catch { /* intentional: silent refetch on focus */ }
    };
    document.addEventListener('visibilitychange', refetchOnFocus);
    return () => document.removeEventListener('visibilitychange', refetchOnFocus);
  }, [approval.id]);

  useEffect(() => {
    return () => { activeRef.current = false; };
  }, []);

  const handleRetry = async () => {
    setIsRetrying(true);
    try {
      const result = await apiClient.retryApprovalExecution(approval.id);
      setPolledStatus(result.status);
      setPolledRetryCount(result.retryCount ?? 0);
      setPolledError(result.lastError ?? null);
      if (result.status === 'approved') {
        setShowSuccess(true);
        successTimerRef.current = setTimeout(() => {
          if (activeRef.current) onResolvedRef.current?.();
        }, 2000);
      } else if (result.status === 'retrying') {
        setPolledStatus('retrying');
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setPolledStatus('retrying');
      } else {
        try {
          const latest = await apiClient.getApproval(approval.id);
          setPolledStatus(latest.status);
          setPolledRetryCount(latest.retryCount ?? 0);
          setPolledError(latest.lastError ?? null);
        } catch {
          setPolledStatus('approved_execution_failed');
        }
        if (!prefersReducedMotion) {
          setShouldShake(true);
          setTimeout(() => setShouldShake(false), 500);
        }
        showErrorToast(err);
      }
    } finally {
      setIsRetrying(false);
    }
  };

  if (showSuccess) {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="rounded-xl border border-success/30 bg-success/[0.03] p-4 mb-6"
        role="status"
        aria-live="polite"
      >
        <div className="flex items-center gap-3">
          <Check className="h-4 w-4 text-success" />
          <p className="text-sm font-medium text-content-primary">
            Rule &ldquo;{ruleName}&rdquo; is now active
          </p>
        </div>
      </motion.div>
    );
  }

  if (polledStatus === 'retrying') {
    return (
      <div
        className="rounded-xl border border-edge bg-surface-secondary/30 p-4 mb-6"
        aria-live="polite"
        aria-busy="true"
        role="status"
      >
        <div className="flex items-center gap-3">
          <Loader2 className="h-4 w-4 animate-spin text-content-tertiary" />
          <p className="text-sm text-content-secondary">Retrying action...</p>
        </div>
      </div>
    );
  }

  if (polledStatus === 'approved_execution_failed') {
    return (
      <motion.div
        animate={shouldShake ? { x: [0, -4, 4, -2, 2, 0] } : {}}
        transition={{ duration: 0.4, ease: 'easeOut' }}
        className="rounded-xl border border-danger/30 bg-danger/[0.03] p-4 mb-6"
        aria-live="polite"
        aria-busy={isRetrying}
        role="status"
      >
        <div className="flex items-start gap-3">
          <div className="h-2.5 w-2.5 rounded-full bg-danger mt-0.5 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-content-primary">
              Execution failed {polledRetryCount > 0 && `— ${polledRetryCount} of 3 retries used`}
            </p>
            {polledError && (
              <p
                className="text-xs text-content-tertiary mt-1 line-clamp-2"
                title={polledError}
              >
                {polledError}
              </p>
            )}
            {!polledError && polledRetryCount === 0 && (
              <p className="text-xs text-content-tertiary mt-1">
                The triggered action could not complete. Try retrying.
              </p>
            )}
            <div className="flex items-center gap-3 mt-3 flex-wrap">
              {polledRetryCount < 3 ? (
                <RetryButton isRetrying={isRetrying} onClick={handleRetry} />
              ) : (
                <p className="text-xs text-content-tertiary">
                  Max retries reached.{' '}
                  <Link
                    href="/settings/integrations"
                    className="text-accent hover:underline"
                  >
                    Check your {actionTypeToIntegration(approval.actionType)} settings
                  </Link>
                </p>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  return null;
}
