'use client';

import { Suspense, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { CheckCircle, AlertTriangle, Shield, ExternalLink, Lock, WifiOff, Loader2, HelpCircle, RotateCcw, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LogoMark } from '@/components/brand/logo';
import { apiClient, ApiError } from '@/lib/api-client';
import { usePermissions } from '@/hooks/use-permissions';
import { toast } from 'sonner';
import { formatErrorForUser } from '@/lib/format-error';
import { EvaluationConfidenceBanner } from '@/components/policies/evaluation-confidence-banner';
import { safeSessionStorage } from '@/lib/safe-storage';

interface ViolationData {
  evaluation: {
    id: string;
    repo: string;
    prNumber: number;
    sha: string;
    passed: boolean;
    enforcementLevel: string;
    conditionResults: Array<{
      condition: Record<string, unknown>;
      passed: boolean;
      actualValue: unknown;
      message: string;
      dataUnavailable?: boolean;
      skipped?: boolean;
      retryAttempts?: number;
      dataNotConfigured?: boolean;
    }>;
    statusPosted: string;
    violationMessage: string | null;
    evaluatedAt: string;
  };
  policy: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    type: string;
    enforcementLevel: string;
    enforcementLabel: string;
    message: string | null;
  } | null;
  batchStats?: {
    total: number;
    evaluated: number;
    errors: number;
  };
}

const STATUS_CONFIG = {
  pass: { icon: CheckCircle, label: 'Passing', borderColor: 'border-success/30', iconColor: 'text-success', bgColor: 'bg-success/5' },
  advisory: { icon: AlertTriangle, label: 'Needs attention', borderColor: 'border-accent/30', iconColor: 'text-accent', bgColor: 'bg-accent/5' },
  warn: { icon: AlertTriangle, label: 'Needs attention', borderColor: 'border-warning/30', iconColor: 'text-warning', bgColor: 'bg-warning/5' },
  block: { icon: Shield, label: 'Action required', borderColor: 'border-danger/30', iconColor: 'text-danger', bgColor: 'bg-danger/5' },
} as const;

function getStatusKey(evaluation: ViolationData['evaluation']): keyof typeof STATUS_CONFIG {
  if (evaluation.passed) return 'pass';
  return evaluation.enforcementLevel as 'advisory' | 'warn' | 'block';
}

const COOLDOWN_DURATION = 30;

type PageState = 'loading' | 'ok' | 'unauthenticated' | 'forbidden' | 'not-found' | 'network-error';

export default function ViolationDetailPage() {
  return (
    <Suspense fallback={
      <main className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="animate-pulse text-sm text-content-tertiary">Loading...</div>
      </main>
    }>
      <ViolationDetailContent />
    </Suspense>
  );
}

function ViolationDetailContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const id = params.id as string;
  const { data: session, status: sessionStatus } = useSession();
  const { canApprove: userCanApprove } = usePermissions();
  const [pageState, setPageState] = useState<PageState>('loading');
  const [data, setData] = useState<ViolationData | null>(null);
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideSubmitted, setOverrideSubmitted] = useState(false);
  const [overrideLoading, setOverrideLoading] = useState(false);
  const [overrideError, setOverrideError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [retryResult, setRetryResult] = useState<'idle' | 'success' | 'still_blocked' | 'error'>('idle');
  const cooldownStorageKey = useMemo(() => `tinyops-retry-cooldown-${id}`, [id]);
  const [cooldownSeconds, setCooldownSeconds] = useState(() => {
    const stored = safeSessionStorage.getItem(`tinyops-retry-cooldown-${id}`);
    if (!stored) return 0;
    const ts = parseInt(stored, 10);
    if (isNaN(ts)) return 0;
    const elapsed = Math.floor((Date.now() - ts) / 1000);
    const remaining = COOLDOWN_DURATION - elapsed;
    if (remaining > 0) return remaining;
    return 0;
  });
  const [wasPersistedCooldown, setWasPersistedCooldown] = useState(false);
  const cooldownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const router = useRouter();

  const fetchViolation = useCallback(() => {
    setPageState('loading');
    apiClient.getViolation(id)
      .then((result) => { setData(result); setPageState('ok'); })
      .catch((err) => {
        if (err instanceof ApiError) {
          if (err.status === 401) setPageState('unauthenticated');
          else if (err.status === 403) setPageState('forbidden');
          else setPageState('not-found');
        } else if (err instanceof TypeError && err.message.includes('fetch')) {
          setPageState('network-error');
        } else {
          setPageState('not-found');
        }
      });
  }, [id]);

  useEffect(() => {
    if (sessionStatus === 'loading') return;
    if (sessionStatus === 'unauthenticated' && pageState === 'ok') {
      setPageState('unauthenticated');
      return;
    }
    fetchViolation();
  }, [sessionStatus, fetchViolation]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleOverrideSubmit = async () => {
    if (!data?.evaluation || !data?.policy) return;
    if (overrideReason.trim().length < 10) return;
    setOverrideLoading(true);
    setOverrideError('');
    try {
      await apiClient.requestOverride(data.policy.id, {
        evaluationId: data.evaluation.id,
        repo: data.evaluation.repo,
        prNumber: data.evaluation.prNumber,
        sha: data.evaluation.sha,
        reason: overrideReason,
      });
      setOverrideSubmitted(true);
    } catch (err) {
      const message = err instanceof ApiError && err.status === 409
        ? 'A pending override already exists for this evaluation'
        : formatErrorForUser(err);
      setOverrideError(message);
      toast.error(message);
    } finally {
      setOverrideLoading(false);
    }
  };

  const handleRetryEvaluation = async () => {
    if (!data?.policy || !data?.evaluation || retrying || cooldownSeconds > 0) return;
    setRetrying(true);
    setRetryResult('idle');
    try {
      const result = await apiClient.retryPolicyEvaluation(data.policy.id, data.evaluation.id);
      if (result.autoRecovered) {
        setRetryResult('success');
        toast.success('Data is now available — check passed');
        setTimeout(() => router.refresh(), 1500);
      } else {
        setRetryResult('still_blocked');
        toast.info('Data still unavailable — check remains blocked');
      }
    } catch (err) {
      setRetryResult('error');
      if (err instanceof ApiError && err.status === 429) {
        toast.error('Rate limited — please wait before retrying');
      } else {
        toast.error(formatErrorForUser(err));
      }
    } finally {
      setRetrying(false);
      setCooldownSeconds(COOLDOWN_DURATION);
      setWasPersistedCooldown(false);
      safeSessionStorage.setItem(cooldownStorageKey, String(Date.now()));
      if (cooldownRef.current) clearInterval(cooldownRef.current);
      cooldownRef.current = setInterval(() => {
        setCooldownSeconds((prev) => {
          if (prev <= 1) {
            if (cooldownRef.current) clearInterval(cooldownRef.current);
            cooldownRef.current = null;
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
  };

  useEffect(() => {
    if (cooldownSeconds > 0) {
      setWasPersistedCooldown(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (cooldownSeconds > 0 && !cooldownRef.current) {
      cooldownRef.current = setInterval(() => {
        setCooldownSeconds((prev) => {
          if (prev <= 1) {
            if (cooldownRef.current) clearInterval(cooldownRef.current);
            cooldownRef.current = null;
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (cooldownRef.current) clearInterval(cooldownRef.current);
      cooldownRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (cooldownSeconds === 0) {
      safeSessionStorage.removeItem(cooldownStorageKey);
      setWasPersistedCooldown(false);
    }
  }, [cooldownSeconds, cooldownStorageKey]);

  const signInUrl = `/login?callbackUrl=${encodeURIComponent(typeof window !== 'undefined' ? window.location.pathname + window.location.search : `/violations/${id}`)}`;

  if (pageState === 'loading') {
    return (
      <main className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="max-w-[640px] w-full mx-auto px-4 py-8 md:py-16 space-y-6">
          <div className="h-7 w-32 bg-surface-secondary rounded animate-pulse" />
          <div className="rounded-xl border border-edge p-6 space-y-4">
            <div className="h-5 w-48 bg-surface-secondary rounded animate-pulse" />
            <div className="h-4 w-64 bg-surface-secondary rounded animate-pulse" />
          </div>
          <div className="space-y-3">
            <div className="h-4 w-24 bg-surface-secondary rounded animate-pulse" />
            <div className="rounded-lg border border-edge p-4">
              <div className="h-4 w-full bg-surface-secondary rounded animate-pulse" />
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (pageState === 'unauthenticated') {
    const policyName = searchParams.get('policy');
    const passed = searchParams.get('passed');
    return (
      <main className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="text-center max-w-sm px-4">
          <div className="flex justify-center mb-6">
            <LogoMark size="md" />
          </div>
          <Lock className="h-10 w-10 text-content-tertiary mx-auto mb-3" />
          {policyName ? (
            <>
              <p className="text-sm text-content-primary font-medium">
                Policy &lsquo;{policyName}&rsquo; {passed === 'true' ? 'passed' : 'failed'}
              </p>
              <p className="text-xs text-content-tertiary mt-1">
                Sign in for full details and to request an override.
              </p>
            </>
          ) : (
            <>
              <p className="text-sm text-content-primary">Sign in to view this policy check</p>
              <p className="text-xs text-content-tertiary mt-1">You need to be signed in to view evaluation details.</p>
            </>
          )}
          <a
            href={signInUrl}
            className="inline-flex items-center gap-2 mt-4 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-surface-primary hover:bg-accent-muted transition-colors"
          >
            Sign in
          </a>
        </div>
      </main>
    );
  }

  if (pageState === 'forbidden') {
    const userEmail = (session as { user?: { email?: string } })?.user?.email;
    return (
      <main className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="text-center max-w-sm px-4">
          <Shield className="h-10 w-10 text-warning mx-auto mb-3" />
          <p className="text-sm text-content-primary">You don&apos;t have access to this evaluation</p>
          <p className="text-xs text-content-tertiary mt-1">This evaluation belongs to a different organization.</p>
          <a
            href="/dashboard"
            className="inline-flex items-center gap-2 mt-4 rounded-lg bg-surface-secondary border border-edge px-4 py-2 text-sm text-content-primary hover:bg-surface-tertiary transition-colors"
          >
            Go to Dashboard
          </a>
          <p className="text-2xs text-content-tertiary mt-4">
            Signed in as {userEmail ?? 'Signed in via GitHub'}
          </p>
        </div>
      </main>
    );
  }

  if (pageState === 'network-error') {
    return (
      <main className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="text-center max-w-sm px-4">
          <WifiOff className="h-10 w-10 text-content-tertiary mx-auto mb-3" />
          <p className="text-sm text-content-primary">Unable to connect</p>
          <p className="text-xs text-content-tertiary mt-1">Check your internet connection and try again.</p>
          <button
            onClick={fetchViolation}
            className="inline-flex items-center gap-2 mt-4 rounded-lg bg-surface-secondary border border-edge px-4 py-2 text-sm text-content-primary hover:bg-surface-tertiary transition-colors"
          >
            Retry
          </button>
        </div>
      </main>
    );
  }

  if (pageState === 'not-found' || !data) {
    return (
      <main className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="text-center">
          <Shield className="h-10 w-10 text-content-tertiary mx-auto mb-3" />
          <p className="text-sm text-content-primary">Evaluation not found</p>
          <p className="text-xs text-content-tertiary mt-1">This link may have expired or the evaluation was removed.</p>
        </div>
      </main>
    );
  }

  const { evaluation, policy } = data;
  const statusKey = getStatusKey(evaluation);
  const config = STATUS_CONFIG[statusKey];
  const StatusIcon = config.icon;

  return (
    <main className="min-h-screen bg-surface-primary text-content-primary">
      <div className="max-w-[640px] mx-auto px-4 py-8 md:py-16">
        <header className="flex items-center gap-2.5 mb-8">
          <LogoMark size="sm" />
          <span className="text-sm font-semibold tracking-tight">TinyOps</span>
        </header>

        <article>
          <div className={cn(
            'rounded-xl border border-l-4 p-6',
            config.borderColor,
            'border-edge',
            config.bgColor,
          )}>
            <div className="flex items-start gap-3 mb-4">
              <StatusIcon className={cn('h-5 w-5 mt-0.5 shrink-0', config.iconColor)} aria-hidden="true" />
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-base font-semibold">{policy?.name ?? 'Policy Check'}</h1>
                  <span className={cn(
                    'inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide',
                    statusKey === 'pass' ? 'bg-success/10 text-success'
                    : statusKey === 'block' ? 'bg-danger/10 text-danger'
                    : statusKey === 'warn' ? 'bg-warning/10 text-warning'
                    : 'bg-accent/10 text-accent',
                  )} aria-label={`Status: ${config.label}`} role="status">
                    {config.label}
                  </span>
                </div>
                <p className="text-xs text-content-tertiary mt-0.5">
                  {evaluation.repo} #{evaluation.prNumber} &middot; {evaluation.sha.slice(0, 7)}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-6 space-y-6">
            {data.batchStats && data.batchStats.errors > 0 && (
              <EvaluationConfidenceBanner
                evaluated={data.batchStats.evaluated}
                total={data.batchStats.total}
              />
            )}

            <section aria-labelledby="checked-heading">
              <h2 id="checked-heading" className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">
                What was checked
              </h2>
              <div className="rounded-lg bg-surface-secondary border border-edge p-4">
                <p className="text-sm text-content-primary">
                  {policy?.description ?? 'Your team has set up policy requirements for this repository.'}
                </p>
              </div>
            </section>

            <section aria-labelledby="happened-heading">
              <h2 id="happened-heading" className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">
                What happened
              </h2>
              <div className="space-y-2">
                {evaluation.conditionResults.some((r) => r.dataUnavailable) && (
                  <div className="rounded-lg border border-warning/20 bg-warning/5 p-4 space-y-3">
                    <div className="flex items-start gap-2.5">
                      <WifiOff className="h-4 w-4 text-warning shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-content-primary">
                          {evaluation.conditionResults.every((r) => r.dataUnavailable)
                            ? 'All data sources were unavailable'
                            : 'Some data sources were unavailable'}
                        </p>
                        <p className="text-xs text-content-tertiary">
                          {evaluation.conditionResults.some((r) => r.dataUnavailable && !r.dataNotConfigured)
                            ? 'The data provider could not be reached after multiple attempts. This may be a temporary outage.'
                            : 'Some checks require data sources that are not yet configured for this repository.'}
                        </p>
                        {evaluation.conditionResults.some((r) => r.retryAttempts && r.retryAttempts > 1) && (
                          <p className="text-2xs text-content-tertiary flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            Retried {Math.max(...evaluation.conditionResults.filter((r) => r.retryAttempts).map((r) => r.retryAttempts!))} times before giving up
                          </p>
                        )}
                      </div>
                    </div>
                    {!evaluation.passed && data.policy && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          onClick={handleRetryEvaluation}
                          disabled={retrying || cooldownSeconds > 0}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors min-h-[36px]',
                            retryResult === 'success'
                              ? 'bg-success/10 text-success border border-success/20'
                              : 'bg-surface-primary border border-edge text-content-primary hover:bg-surface-secondary disabled:opacity-50 disabled:cursor-not-allowed',
                          )}
                        >
                          {retrying ? (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Retrying...
                            </>
                          ) : retryResult === 'success' ? (
                            <>
                              <CheckCircle className="h-3 w-3" />
                              Passed
                            </>
                          ) : cooldownSeconds > 0 ? (
                            <>
                              <Clock className="h-3 w-3" />
                              Retry in {cooldownSeconds}s
                            </>
                          ) : (
                            <>
                              <RotateCcw className="h-3 w-3" />
                              Retry now
                            </>
                          )}
                        </button>
                        {retryResult === 'still_blocked' && (
                          <span className="text-2xs text-content-tertiary">Data still unavailable</span>
                        )}
                        {cooldownSeconds > 0 && wasPersistedCooldown && (
                          <p className="text-xs text-content-tertiary mt-1">
                            Previous retry attempted — cooldown resets in {cooldownSeconds}s
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {evaluation.conditionResults.map((result, i) => (
                  <div
                    key={i}
                    className={cn(
                      'rounded-lg border p-3',
                      result.skipped
                        ? 'border-dashed border-edge bg-surface-secondary/30'
                        : result.dataUnavailable
                          ? 'border-dashed border-warning/20 bg-warning/5'
                          : result.passed
                            ? 'bg-surface-secondary border-edge'
                            : 'bg-danger/5 border-danger/20',
                    )}
                  >
                    <div className="flex items-center gap-2">
                      {result.skipped ? (
                        <HelpCircle className="h-3.5 w-3.5 text-content-tertiary shrink-0" />
                      ) : result.dataUnavailable ? (
                        <WifiOff className="h-3.5 w-3.5 text-warning shrink-0" />
                      ) : result.passed ? (
                        <CheckCircle className="h-3.5 w-3.5 text-success shrink-0" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 text-danger shrink-0" />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className={cn(
                          'text-sm',
                          result.skipped || result.dataUnavailable ? 'text-content-tertiary' : 'text-content-primary',
                        )}>
                          {result.skipped
                            ? `Skipped: ${result.message}`
                            : result.dataUnavailable
                              ? `Could not verify: ${result.message}`
                              : result.message}
                        </p>
                        {result.dataNotConfigured && (
                          <p className="text-2xs text-content-tertiary mt-0.5">
                            This data source is not configured for this repository
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {!evaluation.passed && (
              <section aria-labelledby="fix-heading">
                <h2 id="fix-heading" className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">
                  How to fix
                </h2>
                <div className="rounded-lg bg-surface-secondary border border-edge p-4 space-y-3">
                  <p className="text-sm text-content-primary">
                    {evaluation.violationMessage ?? policy?.message ?? 'Update your PR to meet this policy\'s requirements.'}
                  </p>
                  <p className="text-xs text-content-tertiary">
                    Push a new commit to re-trigger all policy checks automatically.
                  </p>
                </div>
              </section>
            )}

            <section aria-labelledby="help-heading">
              <h2 id="help-heading" className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">
                Need help?
              </h2>
              {evaluation.conditionResults.some((r) => r.dataUnavailable) && !evaluation.passed && (
                <p className="text-xs text-content-tertiary mb-2">
                  This check was blocked because data could not be fetched and the policy is set to fail-closed. An admin can change the behavior to &ldquo;skip&rdquo; or &ldquo;allow&rdquo; if this is expected.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {policy && (
                  <a
                    href={`/policies/${policy.id}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-surface-secondary border border-edge px-3 py-2 text-xs text-content-tertiary hover:text-content-primary hover:border-content-tertiary transition-colors min-h-[44px]"
                  >
                    View this policy <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                {policy && evaluation.conditionResults.some((r) => r.dataUnavailable) && (
                  <a
                    href={`/policies/${policy.id}?section=behavior`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-surface-secondary border border-edge px-3 py-2 text-xs text-content-tertiary hover:text-content-primary hover:border-content-tertiary transition-colors min-h-[44px]"
                  >
                    Change data-unavailable behavior <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                {evaluation.enforcementLevel === 'block' && !evaluation.passed && !overrideSubmitted && (
                  <button
                    onClick={() => setShowOverrideForm(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-surface-secondary border border-edge px-3 py-2 text-xs text-content-tertiary hover:text-content-primary hover:border-content-tertiary transition-colors min-h-[44px]"
                  >
                    Request override
                  </button>
                )}
              </div>
            </section>

            {showOverrideForm && !overrideSubmitted && (
              <section aria-labelledby="override-heading" className="mt-6">
                <h2 id="override-heading" className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">
                  Request Override
                </h2>
                <div className="rounded-lg bg-surface-secondary border border-edge p-4 space-y-3">
                  <p className="text-xs text-content-tertiary">
                    Explain why this PR should bypass this policy. An admin will review your request.
                  </p>
                  <div>
                    <textarea
                      value={overrideReason}
                      onChange={(e) => { setOverrideReason(e.target.value); setOverrideError(''); }}
                      placeholder="Reason for override..."
                      rows={3}
                      maxLength={500}
                      className="w-full px-3 py-2 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 resize-none"
                    />
                    <div className="flex items-center justify-between mt-1">
                      <p className="text-2xs text-content-tertiary">
                        {overrideReason.trim().length < 10 && overrideReason.length > 0
                          ? 'Minimum 10 characters — explain the business reason'
                          : ' '}
                      </p>
                      <p className="text-2xs text-content-tertiary">
                        {overrideReason.trim().length < 10
                          ? `${overrideReason.trim().length}/10 min`
                          : `${overrideReason.length}/500`}
                      </p>
                    </div>
                  </div>
                  <div aria-live="polite">
                    {overrideError && (
                      <p className="text-xs text-danger mb-2">{overrideError}</p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={handleOverrideSubmit}
                      disabled={overrideReason.trim().length < 10 || overrideLoading}
                      className="rounded-lg bg-accent px-4 py-2 text-xs font-medium text-surface-primary hover:bg-accent-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors min-h-[44px] inline-flex items-center gap-2"
                    >
                      {overrideLoading ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Submitting...
                        </>
                      ) : (
                        'Submit Request'
                      )}
                    </button>
                    <button
                      onClick={() => setShowOverrideForm(false)}
                      disabled={overrideLoading}
                      className="rounded-lg bg-surface-tertiary px-4 py-2 text-xs text-content-tertiary hover:text-content-primary disabled:opacity-40 transition-colors min-h-[44px]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </section>
            )}

            {overrideSubmitted && (
              <section className="mt-6" aria-live="polite">
                <div className="rounded-lg bg-accent/5 border border-accent/20 p-4 text-center">
                  <p className="text-sm text-content-primary">Override requested</p>
                  <p className="text-xs text-content-tertiary mt-1">
                    An admin must approve within 72 hours or this request will expire. You&apos;ll be notified when approved.
                  </p>
                  {userCanApprove && (
                    <p className="text-xs text-content-tertiary mt-2">
                      Note: You cannot approve your own override request. Another admin or owner will need to review it.
                    </p>
                  )}
                </div>
              </section>
            )}
          </div>
        </article>

        <footer className="mt-12 pt-6 border-t border-edge text-center">
          <p className="text-xs text-content-tertiary">
            Powered by TinyOps — protect your dev workflow
          </p>
        </footer>
      </div>
    </main>
  );
}
