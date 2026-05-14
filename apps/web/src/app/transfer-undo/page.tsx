'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Loader2, CheckCircle2, AlertTriangle, Shield, Clock } from 'lucide-react';
import { getSession } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { apiClient, ApiError } from '@/lib/api-client';
import { LogoMark } from '@/components/brand/logo';
import { CountdownTimer } from './countdown-timer';
import { ExpiryCountdown } from './expiry-countdown';

interface UndoInfo {
  orgName: string;
  fromUserName: string;
  toUserName: string;
  createdAt: string;
  expiresAt: string;
  status: string;
}

type UndoState =
  | { step: 'loading' }
  | { step: 'confirm'; info: UndoInfo }
  | { step: 'processing'; expiresAt: string }
  | { step: 'success'; orgName: string; blockedAttempts?: number }
  | { step: 'error'; title: string; message: string; expiresAt: string | null }
  | { step: 'rate_limited'; retryAfterMs: number; tier: number; windowPausedUntil?: string; retryAction: 'info' | 'undo'; expiresAt: string | null }
  | { step: 'network_error'; expiresAt: string | null }
  | { step: 'invalid' };

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function TransferUndoContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const token = searchParams.get('token') ?? '';
  const [state, setState] = useState<UndoState>({ step: 'loading' });
  const [submitting, setSubmitting] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [lastRetryWas429, setLastRetryWas429] = useState(false);
  const [fetchTrigger, setFetchTrigger] = useState(0);
  const rateLimitedRef = useRef<HTMLDivElement>(null);
  const redirectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (redirectTimeoutRef.current) clearTimeout(redirectTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
      setState({ step: 'invalid' });
      return;
    }

    apiClient.getUndoInfo(token)
      .then((info) => {
        if (info.status === 'undone') {
          setState({ step: 'error', title: 'Already reversed', message: 'This transfer has already been reversed.', expiresAt: info.expiresAt });
        } else if (new Date(info.expiresAt) < new Date()) {
          setState({ step: 'error', title: 'Link expired', message: 'This undo link has expired. The transfer was completed more than 24 hours ago. Contact the new owner to transfer back.', expiresAt: info.expiresAt });
        } else {
          setState({ step: 'confirm', info });
        }
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && (err.status === 429 || err.code === 'RATE_LIMITED')) {
          const retryAfterMs = typeof err.details?.retryAfterMs === 'number' ? err.details.retryAfterMs : 30000;
          const tier = typeof err.details?.tier === 'number' ? err.details.tier : 2;
          const windowPausedUntil = err.details?.windowPausedUntil as string | undefined;
          setState({ step: 'rate_limited', retryAfterMs, tier, windowPausedUntil, retryAction: 'info', expiresAt: null });
        } else if (!(err instanceof ApiError)) {
          setState({ step: 'network_error', expiresAt: null });
        } else {
          setState({ step: 'invalid' });
        }
      });
  }, [token, fetchTrigger]);

  useEffect(() => {
    if (state.step === 'rate_limited' && rateLimitedRef.current) {
      rateLimitedRef.current.focus();
    }
  }, [state.step]);

  async function handleUndo() {
    if (submitting) return;
    const currentExpiresAt = state.step === 'confirm' ? state.info.expiresAt : (('expiresAt' in state) ? (state as { expiresAt: string | null }).expiresAt : null);
    setSubmitting(true);
    setState({ step: 'processing', expiresAt: currentExpiresAt ?? '' });
    try {
      const result = await apiClient.undoTransfer(token);
      setLastRetryWas429(false);
      setState({ step: 'success', orgName: result.orgName, blockedAttempts: result.blockedAttempts });
      const session = await getSession();
      if (session) {
        redirectTimeoutRef.current = setTimeout(() => router.push('/settings?tab=danger'), 3000);
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && (err.status === 429 || err.code === 'RATE_LIMITED')) {
        const retryAfterMs = typeof err.details?.retryAfterMs === 'number' ? err.details.retryAfterMs : 30000;
        const tier = typeof err.details?.tier === 'number' ? err.details.tier : 2;
        const windowPausedUntil = err.details?.windowPausedUntil as string | undefined;
        setLastRetryWas429(true);
        setState({ step: 'rate_limited', retryAfterMs, tier, windowPausedUntil, retryAction: 'undo', expiresAt: currentExpiresAt });
      } else if (!(err instanceof ApiError)) {
        setLastRetryWas429(false);
        setState({ step: 'network_error', expiresAt: currentExpiresAt });
      } else {
        setLastRetryWas429(false);
        const message = err.message;
        if (message.includes('CONFLICT') || message.includes('already')) {
          setState({ step: 'error', title: 'Already reversed', message: 'This transfer has already been reversed.', expiresAt: currentExpiresAt });
        } else if (message.includes('GONE') || message.includes('expired')) {
          setState({ step: 'error', title: 'Link expired', message: 'This undo link has expired. Contact the new owner to transfer back.', expiresAt: currentExpiresAt });
        } else {
          setState({ step: 'error', title: 'Something went wrong', message, expiresAt: currentExpiresAt });
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleRetry() {
    if (state.step !== 'rate_limited') return;
    if (state.retryAction === 'undo') {
      handleUndo();
    } else {
      setState({ step: 'loading' });
      setFetchTrigger(prev => prev + 1);
    }
  }

  return (
    <div className="min-h-screen bg-bg-primary flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="flex justify-center mb-8">
          <LogoMark className="h-8 w-8" />
        </div>

        <div className="rounded-xl border border-edge bg-surface-secondary p-6">
          {state.step === 'loading' && (
            <div className="text-center py-4" aria-busy="true">
              <Loader2 className="h-6 w-6 animate-spin text-accent mx-auto mb-3" />
              <p className="text-sm text-content-secondary">Loading transfer details...</p>
            </div>
          )}

          {state.step === 'confirm' && (
            <div className="text-center">
              <Shield className="h-8 w-8 text-status-warning mx-auto mb-3" />
              <h1 className="text-sm font-semibold text-content-primary mb-2">Reverse Ownership Transfer</h1>
              <p className="text-xs text-content-tertiary mb-4">
                You transferred <span className="font-medium text-content-secondary">{state.info.orgName}</span> to{' '}
                <span className="font-medium text-content-secondary">{state.info.toUserName}</span>.
                Reversing will make you the owner again.
              </p>
              <div className="flex flex-col gap-2">
                <Button variant="danger" size="sm" onClick={handleUndo} disabled={submitting} className="w-full">
                  Reverse Transfer
                </Button>
                <p className="text-2xs text-content-tertiary">
                  Changed your mind? You can close this page.
                </p>
              </div>
              <p className="text-2xs text-content-tertiary mt-3">
                <Clock className="inline h-3 w-3 mr-1" />
                <ExpiryCountdown
                  expiresAt={state.info.expiresAt}
                  onExpire={() => setState({ step: 'error', title: 'Link expired', message: 'This undo link has expired.', expiresAt: state.info.expiresAt })}
                />
              </p>
            </div>
          )}

          {state.step === 'processing' && (
            <div className="text-center py-4" aria-busy="true">
              <Loader2 className="h-6 w-6 animate-spin text-accent mx-auto mb-3" />
              <p className="text-sm text-content-secondary">Reversing ownership transfer...</p>
              <span aria-live="assertive" className="sr-only">Transfer reversal in progress.</span>
            </div>
          )}

          {state.step === 'success' && (
            <div className="text-center">
              <CheckCircle2 className="h-8 w-8 text-status-success mx-auto mb-3" />
              <h1 className="text-sm font-semibold text-content-primary mb-2">Ownership restored</h1>
              <p className="text-xs text-content-tertiary mb-2">
                You are the owner of {state.orgName} again.
              </p>
              {state.blockedAttempts != null && state.blockedAttempts >= 11 && (
                <div className="rounded-lg border border-edge bg-surface-primary p-2 mt-3">
                  <p className="text-2xs text-content-secondary">
                    <Shield className="inline h-3 w-3 mr-1 text-status-success" />
                    During the undo window, extra verification was required to protect this link.
                  </p>
                </div>
              )}
              <Button variant="secondary" size="sm" className="mt-4" onClick={() => router.push(`/login?callbackUrl=${encodeURIComponent('/settings?tab=danger')}`)}>
                Sign in to manage your team
              </Button>
            </div>
          )}

          {state.step === 'rate_limited' && (
            <div
              className="text-center animate-in fade-in duration-200"
              role="alert"
              aria-live="assertive"
              ref={rateLimitedRef}
              tabIndex={-1}
            >
              <Shield className="h-8 w-8 text-status-warning mx-auto mb-3" />
              <h1 className="text-sm font-semibold text-content-primary mb-2">
                Link temporarily locked
              </h1>
              <p className="text-xs text-content-tertiary mb-3">
                {state.windowPausedUntil
                  ? 'Your undo window is paused and protected while this link is locked.'
                  : 'This link is temporarily paused for security. It will unlock automatically.'}
              </p>
              {state.tier <= 2 ? (
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 mb-4">
                  <CountdownTimer
                    durationMs={state.retryAfterMs + 3000}
                    onComplete={() => {
                      if (retryCount >= 1 && lastRetryWas429) {
                        setState({ step: 'error', title: 'Still locked', message: 'Please try again in a few minutes or contact hello@tinyops.cc.', expiresAt: state.expiresAt });
                        return;
                      }
                      setRetryCount(prev => prev + 1);
                      handleRetry();
                    }}
                  />
                </div>
              ) : (
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 mb-4">
                  <p className="text-xs text-content-secondary">
                    Available again around <span className="font-mono font-medium">{formatTime(Date.now() + state.retryAfterMs)}</span>
                  </p>
                  <p className="text-2xs text-content-tertiary mt-1">You can close this tab and come back later.</p>
                  <Button variant="secondary" size="sm" className="mt-3" onClick={handleRetry}>
                    Try Again
                  </Button>
                </div>
              )}
              {!state.windowPausedUntil && state.tier >= 3 && (
                <div className="rounded-lg border border-status-danger/20 bg-status-danger/5 p-3 mt-3">
                  <p className="text-xs text-content-primary font-medium">
                    If you need to undo this transfer urgently:
                  </p>
                  <ul className="text-xs text-content-secondary mt-1 space-y-1">
                    <li><a href={`/login?callbackUrl=${encodeURIComponent('/settings?tab=danger')}`} className="text-accent hover:underline">Sign in to manage this transfer</a></li>
                    <li>Or contact <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a></li>
                  </ul>
                </div>
              )}
              <p className="text-xs text-content-tertiary mt-3">
                If this wasn&apos;t you, contact{' '}
                <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">
                  hello@tinyops.cc
                </a>
              </p>
            </div>
          )}

          {state.step === 'network_error' && (
            <div className="text-center" role="alert" aria-live="assertive" aria-atomic="true">
              <AlertTriangle className="h-8 w-8 text-status-warning mx-auto mb-3" />
              <h1 className="text-sm font-semibold text-content-primary mb-2">Connection lost</h1>
              <p className="text-xs text-content-tertiary mb-3">Could not reach the server. Check your connection.</p>
              {state.expiresAt && new Date(state.expiresAt) > new Date() && (
                <p className="text-2xs text-content-tertiary mb-3">
                  <Clock className="inline h-3 w-3 mr-1" />
                  <ExpiryCountdown expiresAt={state.expiresAt} onExpire={() => {}} />
                </p>
              )}
              <Button variant="secondary" size="sm" onClick={() => {
                setState({ step: 'loading' });
                setFetchTrigger(prev => prev + 1);
              }}>
                Try Again
              </Button>
            </div>
          )}

          {state.step === 'error' && (
            <div className="text-center" role="alert" aria-live="assertive" aria-atomic="true">
              <AlertTriangle className="h-8 w-8 text-status-warning mx-auto mb-3" />
              <h1 className="text-sm font-semibold text-content-primary mb-2">{state.title}</h1>
              <p className="text-xs text-content-tertiary mb-3">{state.message}</p>
              {state.expiresAt && new Date(state.expiresAt) > new Date() && (
                <p className="text-2xs text-content-tertiary mb-3">
                  <Clock className="inline h-3 w-3 mr-1" />
                  <ExpiryCountdown expiresAt={state.expiresAt} onExpire={() => {}} />
                </p>
              )}
              {state.title === 'Something went wrong' && (
                <div className="rounded-lg border border-edge bg-surface-primary p-3 mb-4 text-left">
                  <p className="text-xs text-content-secondary mb-2">
                    The automatic reversal is temporarily unavailable. Your undo window has been extended while we process this.
                  </p>
                  <div className="flex flex-col gap-2">
                    <a
                      href={`mailto:hello@tinyops.cc?subject=Transfer%20Undo%20Request%20-%20${token.slice(0, 8)}&body=Token%20reference:%20${token.slice(0, 8)}%0A%0APlease%20reverse%20my%20ownership%20transfer.`}
                      className="inline-flex items-center justify-center gap-2 rounded-lg bg-accent text-white text-xs font-medium px-3 py-2 hover:bg-accent/90 transition-colors"
                    >
                      Email support
                    </a>
                    <button
                      onClick={() => { navigator.clipboard.writeText(token.slice(0, 8)); }}
                      className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
                    >
                      Copy reference: {token.slice(0, 8)}
                    </button>
                  </div>
                </div>
              )}
              <Button variant="secondary" size="sm" onClick={async () => {
                try {
                  const session = await getSession();
                  if (session) {
                    router.push('/settings?tab=danger');
                  } else {
                    router.push(`/login?callbackUrl=${encodeURIComponent('/settings?tab=danger')}`);
                  }
                } catch {
                  router.push(`/login?callbackUrl=${encodeURIComponent('/settings?tab=danger')}`);
                }
              }}>
                Go to Settings
              </Button>
            </div>
          )}

          {state.step === 'invalid' && (
            <div className="text-center">
              <AlertTriangle className="h-8 w-8 text-status-warning mx-auto mb-3" />
              <h1 className="text-sm font-semibold text-content-primary mb-2">Invalid link</h1>
              <p className="text-xs text-content-tertiary mb-4">
                This link is invalid. It may have been copied incorrectly.
              </p>
              <Button variant="secondary" size="sm" onClick={() => router.push('/')}>
                Go to Dashboard
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function TransferUndoPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-bg-primary flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-accent" />
      </div>
    }>
      <TransferUndoContent />
    </Suspense>
  );
}
