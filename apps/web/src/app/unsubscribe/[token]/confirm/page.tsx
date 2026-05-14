'use client';

import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { Check, Loader2, AlertTriangle, ShieldAlert } from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { logger } from '@/lib/logger';
import { env } from '@/env';

const API_URL = env.NEXT_PUBLIC_API_URL;

const FREQUENCY_LABELS: Record<string, string> = {
  immediate: 'Instant (one email per event)',
  daily_digest: 'Daily digest (summary at 9:00 AM)',
};

type PageState = 'loading' | 'confirm' | 'already_at_target' | 'success' | 'error';
type ErrorType = 'missing_params' | 'expired_token' | 'invalid_params' | 'mandatory' | 'rate_limited' | 'network';

interface ConfirmationData {
  category: string;
  currentFrequency: string;
  targetFrequency: string;
  alreadyAtTarget: boolean;
  categoryLabel: string;
}

interface SuccessData {
  category: string;
  frequency: string;
  previousFrequency: string;
  categoryLabel: string;
  undoAvailable: boolean;
  undoExpiresAt?: string;
}

function ConfirmFrequencyPageInner() {
  const { token } = useParams<{ token: string }>();
  const searchParams = useSearchParams();
  const category = searchParams.get('category');
  const frequency = searchParams.get('frequency');

  const [state, setState] = useState<PageState>('loading');
  const [errorType, setErrorType] = useState<ErrorType | null>(null);
  const [confirmData, setConfirmData] = useState<ConfirmationData | null>(null);
  const [successData, setSuccessData] = useState<SuccessData | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const cooldownRef = useRef<NodeJS.Timeout | null>(null);
  const focusTargetRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    return () => { if (cooldownRef.current) clearInterval(cooldownRef.current); };
  }, []);

  useEffect(() => {
    if (state !== 'loading') {
      focusTargetRef.current?.focus();
    }
  }, [state]);

  const fetchConfirmation = useCallback(async () => {
    if (!category || !frequency) {
      setState('error');
      setErrorType('missing_params');
      return;
    }

    try {
      const res = await fetch(
        `${API_URL}/api/unsubscribe/${token}/category/${category}/frequency/${frequency}`,
        { headers: { 'Accept': 'application/json' } },
      );

      if (res.status === 404) {
        setState('error');
        setErrorType('expired_token');
        return;
      }

      if (res.status === 429) {
        handleRateLimitResponse(res);
        setState('error');
        setErrorType('rate_limited');
        return;
      }

      if (!res.ok) {
        const body = await res.json().catch((err) => { logger.error('Failed to parse unsubscribe response', { err }); return {}; });
        if (body.message === 'mandatory') {
          setState('error');
          setErrorType('mandatory');
        } else if (body.message === 'unknown_category' || body.message === 'invalid_frequency') {
          setState('error');
          setErrorType('invalid_params');
        } else {
          setState('error');
          setErrorType('network');
        }
        return;
      }

      const data: ConfirmationData = await res.json();
      setConfirmData(data);

      if (data.alreadyAtTarget) {
        setState('already_at_target');
      } else {
        setState('confirm');
      }
    } catch {
      setState('error');
      setErrorType('network');
    }
  }, [token, category, frequency]);

  useEffect(() => {
    fetchConfirmation();
  }, [fetchConfirmation]);

  const handleRateLimitResponse = (res: Response) => {
    const headerValue = res.headers.get('retry-after');
    const parsed = parseInt(headerValue ?? '60', 10);
    const retryAfter = Math.max(1, Number.isNaN(parsed) ? 60 : parsed);
    setCooldownSeconds(retryAfter);

    if (cooldownRef.current) clearInterval(cooldownRef.current);
    cooldownRef.current = setInterval(() => {
      setCooldownSeconds((s) => {
        if (s <= 1) {
          if (cooldownRef.current) clearInterval(cooldownRef.current);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
  };

  const handleConfirm = async () => {
    if (submitting) return;
    setSubmitting(true);

    try {
      const res = await fetch(
        `${API_URL}/api/unsubscribe/${token}/category/${category}/frequency/${frequency}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' } },
      );

      if (res.status === 429) {
        handleRateLimitResponse(res);
        setState('error');
        setErrorType('rate_limited');
        setSubmitting(false);
        return;
      }

      if (!res.ok) {
        setState('error');
        setErrorType('network');
        setSubmitting(false);
        return;
      }

      const data = await res.json();
      if (data.alreadyAtTarget) {
        setState('already_at_target');
      } else {
        setSuccessData(data);
        setState('success');
      }
    } catch {
      setState('error');
      setErrorType('network');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndo = async () => {
    if (!successData || submitting) return;
    setSubmitting(true);

    try {
      const res = await fetch(
        `${API_URL}/api/unsubscribe/${token}/category/${successData.category}/frequency/${successData.previousFrequency}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' } },
      );

      if (res.status === 429) {
        handleRateLimitResponse(res);
        setState('error');
        setErrorType('rate_limited');
        setSubmitting(false);
        return;
      }

      if (!res.ok) {
        setState('error');
        setErrorType('network');
        setSubmitting(false);
        return;
      }

      setConfirmData((prev) => prev ? {
        ...prev,
        alreadyAtTarget: true,
        targetFrequency: successData!.previousFrequency,
      } : prev);
      setState('already_at_target');
    } catch {
      setState('error');
      setErrorType('network');
    } finally {
      setSubmitting(false);
    }
  };

  const getMiniPreview = () => {
    if (!confirmData) return '';
    const label = confirmData.categoryLabel.toLowerCase();
    if (frequency === 'daily_digest') {
      return `Instead of getting an email for every ${label} event, you'll receive one daily summary at 9:00 AM.`;
    }
    return `Instead of a daily summary, you'll get an email immediately when ${label} events occur.`;
  };

  if (state === 'loading') {
    return (
      <div className="min-h-screen bg-gradient-surface flex items-center justify-center">
        <div className="w-full max-w-md px-6">
          <div className="bg-bg-surface rounded-xl shadow-lg p-12">
            <div className="flex justify-center mb-8">
              <div className="h-12 w-12 rounded-lg animate-shimmer" />
            </div>
            <div className="h-5 w-3/4 mx-auto animate-shimmer rounded mb-6" />
            <div className="h-32 rounded-lg animate-shimmer mb-6" />
            <div className="h-11 w-full rounded-md animate-shimmer" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-surface flex items-center justify-center">
      <div className="w-full max-w-md px-6">
        <div className="bg-bg-surface rounded-xl shadow-lg p-12" aria-live="polite">
          <div className="flex justify-center mb-8">
            <Logo size="lg" />
          </div>

          {state === 'confirm' && confirmData && (
            <div className="animate-in fade-in duration-200">
              <h1 ref={(el) => { focusTargetRef.current = el; }} tabIndex={-1} className="text-lg font-medium text-text-primary text-center mb-6 outline-none">
                Change notification frequency
              </h1>

              <div className="rounded-lg border border-line-subtle bg-bg-raised p-4 mb-6">
                <div className="text-sm font-medium text-text-primary mb-3">
                  {confirmData.categoryLabel}
                </div>
                <div className="space-y-2 text-sm text-text-secondary">
                  <div>Current: {FREQUENCY_LABELS[confirmData.currentFrequency] ?? confirmData.currentFrequency}</div>
                  <div>Change to: <span className="text-text-primary font-medium">{FREQUENCY_LABELS[confirmData.targetFrequency] ?? confirmData.targetFrequency}</span></div>
                </div>
                <p id="change-description" className="text-xs text-text-tertiary mt-3 pt-3 border-t border-line-subtle">
                  {getMiniPreview()}
                </p>
              </div>

              <button
                onClick={handleConfirm}
                disabled={submitting}
                aria-describedby="change-description"
                className="w-full h-11 rounded-md bg-accent text-white text-sm font-medium hover:bg-accent-hover transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Updating...
                  </>
                ) : (
                  'Confirm Change'
                )}
              </button>

              <a
                href={`/unsubscribe/${token}`}
                className="block text-center text-sm text-text-tertiary hover:text-text-primary mt-4 transition-colors"
              >
                No thanks, keep current settings
              </a>

              <div className="border-t border-line-subtle mt-6 pt-4">
                <a
                  href={`/unsubscribe/${token}`}
                  className="block text-center text-xs text-text-placeholder hover:text-text-secondary transition-colors"
                >
                  Manage all notification preferences
                </a>
              </div>
            </div>
          )}

          {state === 'already_at_target' && confirmData && (
            <div className="animate-in fade-in duration-200 text-center">
              <div className="w-12 h-12 rounded-full bg-status-success-subtle flex items-center justify-center mx-auto mb-4">
                <Check className="w-6 h-6 text-status-success" />
              </div>
              <h1 ref={(el) => { focusTargetRef.current = el; }} tabIndex={-1} className="text-lg font-medium text-text-primary mb-2 outline-none">
                Already set
              </h1>
              <p className="text-sm text-text-secondary">
                Your {confirmData.categoryLabel} notifications are already set to {FREQUENCY_LABELS[confirmData.targetFrequency] ?? confirmData.targetFrequency}. No change needed.
              </p>
              <a
                href={`/unsubscribe/${token}`}
                className="inline-block mt-6 text-sm text-accent hover:underline"
              >
                Manage all notification preferences
              </a>
            </div>
          )}

          {state === 'success' && successData && (
            <div className="animate-in fade-in zoom-in-95 duration-300 text-center">
              <div className="w-12 h-12 rounded-full bg-status-success-subtle flex items-center justify-center mx-auto mb-4 animate-in zoom-in-50 duration-300">
                <Check className="w-6 h-6 text-status-success" />
              </div>
              <h1 ref={(el) => { focusTargetRef.current = el; }} tabIndex={-1} className="text-lg font-medium text-text-primary mb-2 outline-none">
                Updated
              </h1>
              <p className="text-sm text-text-secondary mb-6">
                Your {successData.categoryLabel} notifications are now set to {FREQUENCY_LABELS[successData.frequency] ?? successData.frequency}.
              </p>

              {successData.undoAvailable && (
                <button
                  onClick={handleUndo}
                  disabled={submitting}
                  className="text-sm text-accent hover:underline disabled:opacity-50"
                >
                  {submitting ? 'Reverting...' : 'Undo (available for 7 days)'}
                </button>
              )}

              <a
                href={`/unsubscribe/${token}`}
                className="block mt-4 text-xs text-text-placeholder hover:text-text-secondary transition-colors"
              >
                Manage all notification preferences
              </a>
            </div>
          )}

          {state === 'error' && (
            <div ref={(el) => { focusTargetRef.current = el; }} tabIndex={-1} className="animate-in fade-in duration-200 text-center outline-none">
              {errorType === 'expired_token' && (
                <>
                  <div className="w-12 h-12 rounded-full bg-status-danger-subtle flex items-center justify-center mx-auto mb-4">
                    <AlertTriangle className="w-6 h-6 text-status-danger" />
                  </div>
                  <h1 className="text-lg font-medium text-text-primary mb-2">
                    This link has expired
                  </h1>
                  <p className="text-sm text-text-secondary mb-6">
                    Log in to manage your notification preferences.
                  </p>
                  <a
                    href={`/login?callbackUrl=${encodeURIComponent('/settings?tab=notifications')}`}
                    className="inline-flex items-center h-11 px-6 rounded-md bg-accent text-white text-sm font-medium hover:bg-accent-hover transition-colors"
                  >
                    Go to settings
                  </a>
                </>
              )}

              {errorType === 'missing_params' && (
                <>
                  <div className="w-12 h-12 rounded-full bg-status-warning-subtle flex items-center justify-center mx-auto mb-4">
                    <AlertTriangle className="w-6 h-6 text-status-warning" />
                  </div>
                  <h1 className="text-lg font-medium text-text-primary mb-2">
                    Invalid link
                  </h1>
                  <p className="text-sm text-text-secondary mb-6">
                    This link is missing required information. Manage your preferences directly.
                  </p>
                  <a
                    href={`/unsubscribe/${token}`}
                    className="inline-flex items-center h-11 px-6 rounded-md bg-accent text-white text-sm font-medium hover:bg-accent-hover transition-colors"
                  >
                    Manage preferences
                  </a>
                </>
              )}

              {errorType === 'invalid_params' && (
                <>
                  <div className="w-12 h-12 rounded-full bg-status-warning-subtle flex items-center justify-center mx-auto mb-4">
                    <AlertTriangle className="w-6 h-6 text-status-warning" />
                  </div>
                  <h1 className="text-lg font-medium text-text-primary mb-2">
                    Something went wrong
                  </h1>
                  <p className="text-sm text-text-secondary mb-6">
                    This notification category or frequency option doesn&apos;t exist.
                  </p>
                  <a
                    href={`/unsubscribe/${token}`}
                    className="inline-flex items-center h-11 px-6 rounded-md bg-accent text-white text-sm font-medium hover:bg-accent-hover transition-colors"
                  >
                    Manage preferences
                  </a>
                </>
              )}

              {errorType === 'mandatory' && (
                <>
                  <div className="w-12 h-12 rounded-full bg-bg-raised flex items-center justify-center mx-auto mb-4">
                    <ShieldAlert className="w-6 h-6 text-text-secondary" />
                  </div>
                  <h1 className="text-lg font-medium text-text-primary mb-2">
                    Cannot change this category
                  </h1>
                  <p className="text-sm text-text-secondary mb-6">
                    This category is required for account security and cannot be changed.
                  </p>
                  <a
                    href={`/unsubscribe/${token}`}
                    className="inline-flex items-center h-11 px-6 rounded-md bg-accent text-white text-sm font-medium hover:bg-accent-hover transition-colors"
                  >
                    View preferences you can change
                  </a>
                </>
              )}

              {errorType === 'rate_limited' && (
                <>
                  <div className="w-12 h-12 rounded-full bg-status-warning-subtle flex items-center justify-center mx-auto mb-4">
                    <AlertTriangle className="w-6 h-6 text-status-warning" />
                  </div>
                  <h1 className="text-lg font-medium text-text-primary mb-2">
                    Too many changes
                  </h1>
                  <p className="text-sm text-text-secondary mb-6">
                    {cooldownSeconds > 0
                      ? `Try again in ${cooldownSeconds} seconds.`
                      : 'Please wait a moment before trying again.'}
                  </p>
                  <button
                    onClick={() => { setState('loading'); fetchConfirmation(); }}
                    disabled={cooldownSeconds > 0}
                    className="inline-flex items-center h-11 px-6 rounded-md bg-accent text-white text-sm font-medium hover:bg-accent-hover transition-colors disabled:opacity-50"
                  >
                    {cooldownSeconds > 0 ? `Wait ${cooldownSeconds}s` : 'Retry'}
                  </button>
                </>
              )}

              {errorType === 'network' && (
                <>
                  <div className="w-12 h-12 rounded-full bg-status-danger-subtle flex items-center justify-center mx-auto mb-4">
                    <AlertTriangle className="w-6 h-6 text-status-danger" />
                  </div>
                  <h1 className="text-lg font-medium text-text-primary mb-2">
                    Connection error
                  </h1>
                  <p className="text-sm text-text-secondary mb-6">
                    Please check your internet and try again.
                  </p>
                  <button
                    onClick={() => { setState('loading'); fetchConfirmation(); }}
                    className="inline-flex items-center h-11 px-6 rounded-md bg-accent text-white text-sm font-medium hover:bg-accent-hover transition-colors"
                  >
                    Retry
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ConfirmFrequencyPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-gradient-surface flex items-center justify-center">
        <div className="w-full max-w-md px-6">
          <div className="bg-bg-surface rounded-xl shadow-lg p-12">
            <div className="flex justify-center mb-8">
              <div className="h-12 w-12 rounded-lg animate-shimmer" />
            </div>
            <div className="h-5 w-3/4 mx-auto animate-shimmer rounded mb-6" />
            <div className="h-32 rounded-lg animate-shimmer mb-6" />
            <div className="h-11 w-full rounded-md animate-shimmer" />
          </div>
        </div>
      </div>
    }>
      <ConfirmFrequencyPageInner />
    </Suspense>
  );
}
