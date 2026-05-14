'use client';

import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import { Check, Loader2, AlertTriangle, Lock, Mail, Clock, Link2 } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Toaster, toast } from 'sonner';
import { Logo } from '@/components/brand/logo';
import { env } from '@/env';
import { CATEGORY_LABELS } from '@tinyops/shared';

const API_URL = env.NEXT_PUBLIC_API_URL;

interface Preference {
  category: string;
  emailEnabled: boolean;
  emailFrequency: string;
  mandatory: boolean;
}


function UnsubscribePageInner() {
  const { token } = useParams<{ token: string }>();
  const normalizedToken = token.toLowerCase();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [preferences, setPreferences] = useState<Preference[]>([]);
  const [scopedView, setScopedView] = useState(false);
  const [scopedCategory, setScopedCategory] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tokenExpired, setTokenExpired] = useState(false);
  const [saving, setSaving] = useState<Record<string, 'saving' | 'saved' | 'error' | 'rate_limited'>>({});
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [bulkSuccess, setBulkSuccess] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const cooldownRef = useRef<NodeJS.Timeout | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const categoryParam = searchParams.get('c');
  const updatedParam = searchParams.get('updated');
  const errorParam = searchParams.get('error');
  const hasShownFeedback = useRef(false);

  useEffect(() => {
    if (hasShownFeedback.current) return;
    if (!updatedParam && !errorParam) return;
    hasShownFeedback.current = true;

    if (updatedParam) {
      const label = CATEGORY_LABELS[updatedParam] ?? updatedParam;
      toast.success(`${label} preference updated`, { duration: 4000 });
    }
    if (errorParam === 'unknown_category') {
      toast.error('This notification category could not be found. Manage your preferences below.', { duration: 6000 });
    } else if (errorParam === 'invalid_frequency') {
      toast.error('Invalid frequency option. Choose a preference below.', { duration: 6000 });
    } else if (errorParam === 'mandatory') {
      toast.error('This category cannot be changed — it is required for account security.', { duration: 6000 });
    } else if (errorParam) {
      toast.error('Something went wrong. You can manage your preferences below.', { duration: 6000 });
    }

    router.replace(`/unsubscribe/${normalizedToken}${categoryParam ? `?c=${categoryParam}` : ''}`, { scroll: false });
  }, [updatedParam, errorParam, router, normalizedToken, categoryParam]);

  useEffect(() => {
    if (token !== normalizedToken) {
      router.replace(`/unsubscribe/${normalizedToken}${categoryParam ? `?c=${categoryParam}` : ''}`, { scroll: false });
    }
  }, [token, normalizedToken, router, categoryParam]);

  const fetchPreferences = useCallback(async () => {
    if (!/^[a-f0-9]{64}$/.test(normalizedToken)) {
      setLoading(false);
      setError('malformed');
      return;
    }
    try {
      const res = await fetch(`${API_URL}/api/unsubscribe/${normalizedToken}${categoryParam ? `?c=${categoryParam}` : ''}`);
      if (res.status === 410) {
        setTokenExpired(true);
        setLoading(false);
        return;
      }
      if (res.status === 429) {
        handleRateLimitResponse(res);
        setLoading(false);
        return;
      }
      if (!res.ok) {
        if (res.status === 404) {
          setError('invalid');
          return;
        }
        throw new Error('Failed to load preferences');
      }
      const data = await res.json();
      const prefs = Array.isArray(data) ? data : data.preferences;
      setPreferences(prefs);
      setScopedView(data.scopedView ?? false);
      setScopedCategory(data.category ?? null);
      if (data.expiresAt) setExpiresAt(data.expiresAt);
    } catch {
      setError('network');
    } finally {
      setLoading(false);
    }
  }, [normalizedToken, categoryParam]);

  useEffect(() => {
    fetchPreferences();
  }, [fetchPreferences]);

  const retryAttempts = useRef(0);
  const hasBeenRateLimited = useRef(false);

  useEffect(() => {
    if (isRateLimited) {
      hasBeenRateLimited.current = true;
    }
  }, [isRateLimited]);

  useEffect(() => {
    if (!hasBeenRateLimited.current) return;
    if (isRateLimited === false && preferences.length === 0 && !error && retryAttempts.current < 3) {
      retryAttempts.current += 1;
      setLoading(true);
      fetchPreferences();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRateLimited]);

  useEffect(() => {
    return () => { if (cooldownRef.current) clearInterval(cooldownRef.current); };
  }, []);

  useEffect(() => {
    if (!isRateLimited) {
      setSaving((s) => {
        const next = { ...s };
        let changed = false;
        for (const key of Object.keys(next)) {
          if (next[key] === 'rate_limited') { delete next[key]; changed = true; }
        }
        return changed ? next : s;
      });
    }
  }, [isRateLimited]);

  const handleRateLimitResponse = (res: Response) => {
    const headerValue = res.headers.get('retry-after');
    const parsed = parseInt(headerValue ?? '60', 10);
    const retryAfter = Math.max(1, Number.isNaN(parsed) ? 60 : parsed);
    setCooldownSeconds(retryAfter);
    setIsRateLimited(true);

    if (cooldownRef.current) clearInterval(cooldownRef.current);
    cooldownRef.current = setInterval(() => {
      setCooldownSeconds((s) => {
        if (s <= 1) {
          setIsRateLimited(false);
          if (cooldownRef.current) clearInterval(cooldownRef.current);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
  };

  const handleResendLink = async () => {
    setResending(true);
    setResendError(null);
    try {
      const res = await fetch(`${API_URL}/api/unsubscribe/${normalizedToken}/resend`, { method: 'POST' });
      if (res.status === 429) {
        setResendError('rate_limited');
      } else if (!res.ok) {
        setResendError('network');
      } else {
        setResent(true);
      }
    } catch {
      setResendError('network');
    } finally {
      setResending(false);
    }
  };

  const toggleCategory = async (category: string, currentEnabled: boolean) => {
    setSaving((s) => ({ ...s, [category]: 'saving' }));
    try {
      const endpoint = currentEnabled
        ? `${API_URL}/api/unsubscribe/${normalizedToken}/category/${category}`
        : `${API_URL}/api/unsubscribe/${normalizedToken}/category/${category}/enable`;
      const res = await fetch(endpoint, { method: 'POST' });
      if (res.status === 429) {
        handleRateLimitResponse(res);
        setSaving((s) => ({ ...s, [category]: 'rate_limited' }));
        return;
      }
      if (!res.ok) throw new Error();

      setPreferences((prefs) =>
        prefs.map((p) =>
          p.category === category ? { ...p, emailEnabled: !currentEnabled } : p,
        ),
      );
      setSaving((s) => ({ ...s, [category]: 'saved' }));
      if (currentEnabled) {
        toast.success(`${CATEGORY_LABELS[category] ?? category} emails turned off`, { duration: 3000 });
      } else {
        toast.success(`${CATEGORY_LABELS[category] ?? category} emails re-enabled`, { duration: 3000 });
      }
      setTimeout(() => setSaving((s) => { const { [category]: _, ...rest } = s; return rest; }), 1500);
    } catch {
      setSaving((s) => ({ ...s, [category]: 'error' }));
      setTimeout(() => setSaving((s) => { const { [category]: _, ...rest } = s; return rest; }), 5000);
    }
  };

  const unsubscribeAll = async () => {
    setSaving((s) => ({ ...s, _all: 'saving' }));
    try {
      const res = await fetch(`${API_URL}/api/unsubscribe/${normalizedToken}/all`, {
        method: 'POST',
      });
      if (res.status === 429) {
        handleRateLimitResponse(res);
        setSaving((s) => ({ ...s, _all: 'rate_limited' }));
        return;
      }
      if (!res.ok) throw new Error();
      setPreferences((prefs) =>
        prefs.map((p) => (p.mandatory ? p : { ...p, emailEnabled: false })),
      );
      setBulkSuccess(true);
      setSaving((s) => ({ ...s, _all: 'saved' }));
      setTimeout(() => setSaving((s) => { const { _all: _, ...rest } = s; return rest; }), 2000);
    } catch {
      setSaving((s) => ({ ...s, _all: 'error' }));
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="w-full max-w-md px-6">
          <div className="flex justify-center mb-8">
            <Logo size="lg" />
          </div>
          {[...Array(5)].map((_, i) => (
            <div key={i} className="h-14 rounded-lg bg-surface-secondary animate-pulse mb-3" />
          ))}
        </div>
      </div>
    );
  }

  if (tokenExpired) {
    return (
      <div className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="w-full max-w-md px-6 text-center">
          <div className="flex justify-center mb-6">
            <Logo size="lg" />
          </div>
          <div className="mx-auto w-12 h-12 rounded-full bg-warning/10 flex items-center justify-center mb-4">
            <Clock className="w-6 h-6 text-warning" />
          </div>
          <h2 className="text-lg font-medium text-content-primary mb-2">This link is no longer active</h2>
          <p className="text-sm text-content-secondary mb-6">
            For your security, unsubscribe links expire periodically.
          </p>

          {!resent && !resendError && (
            <button
              onClick={handleResendLink}
              disabled={resending}
              className="px-4 py-2 rounded-lg bg-accent/10 text-accent text-sm font-medium hover:bg-accent/20 transition-colors disabled:opacity-50"
            >
              {resending ? 'Sending...' : 'Send me a new link'}
            </button>
          )}

          {resent && (
            <p className="text-sm text-success flex items-center justify-center gap-1.5">
              <Check className="w-4 h-4" />
              Done! Check your inbox for a fresh unsubscribe link.
            </p>
          )}

          {resendError && (
            <div className="space-y-2">
              {resendError === 'rate_limited' ? (
                <p className="text-xs text-warning">
                  You can request a new link again in a few minutes.
                </p>
              ) : (
                <p className="text-xs text-danger">
                  Could not send a new link. Try again in a few minutes, or sign in to manage preferences.
                </p>
              )}
            </div>
          )}

          <p className="text-xs text-content-tertiary pt-4">
            Or{' '}
            <a href="/login?redirect=/settings?tab=notifications" className="text-accent hover:underline">
              sign in to manage preferences directly
            </a>
          </p>
        </div>
      </div>
    );
  }

  if (error === 'invalid') {
    return (
      <div className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="w-full max-w-md px-6 text-center">
          <div className="flex justify-center mb-6">
            <Logo size="lg" />
          </div>
          <div className="w-12 h-12 rounded-full bg-danger/10 flex items-center justify-center mx-auto mb-4">
            <AlertTriangle className="w-6 h-6 text-danger" />
          </div>
          <h1 className="text-lg font-medium text-content-primary mb-2">
            This link has expired or is invalid
          </h1>
          <p className="text-sm text-content-secondary mb-6">
            Log in to manage your preferences in Settings, or contact{' '}
            <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">
              hello@tinyops.cc
            </a>
          </p>
          <a
            href="/"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-sm font-medium text-surface-primary hover:bg-accent/90 transition-colors"
          >
            Go to TinyOps
          </a>
        </div>
      </div>
    );
  }

  if (error === 'malformed') {
    return (
      <div className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="w-full max-w-md px-6 text-center">
          <div className="flex justify-center mb-6">
            <Logo size="lg" />
          </div>
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className="space-y-4"
          >
            <div className="p-3 rounded-full bg-amber-500/10 w-fit mx-auto">
              <Link2 className="h-6 w-6 text-amber-500" />
            </div>
            <h2 className="text-xl font-semibold text-content-primary">This link doesn&apos;t look right</h2>
            <p className="text-sm text-content-secondary max-w-md">
              The unsubscribe link may have been truncated by your email client.
              Try copying the full link from your email and pasting it directly
              in your browser&apos;s address bar.
            </p>
            <a
              href="/login?redirect=/settings?tab=notifications"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-edge text-sm text-content-primary hover:bg-surface-secondary transition-colors"
            >
              Manage in Settings
            </a>
          </motion.div>
        </div>
      </div>
    );
  }

  if (isRateLimited && preferences.length === 0) {
    return (
      <div className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="w-full max-w-md px-6 text-center space-y-2">
          <div className="flex justify-center mb-6">
            <Logo size="lg" />
          </div>
          <p className="text-sm text-content-secondary" aria-live="polite" aria-atomic="true">
            Too many requests. Retrying automatically. Your link is still valid.
          </p>
          <p className="text-xs text-content-tertiary tabular-nums">
            {cooldownSeconds}s remaining
          </p>
        </div>
      </div>
    );
  }

  if (error === 'network') {
    return (
      <div className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="w-full max-w-md px-6 text-center">
          <Logo size="lg" />
          <p className="text-sm text-content-secondary mt-6 mb-4">
            Couldn&apos;t load your preferences.
          </p>
          <button
            onClick={() => { setError(null); setLoading(true); fetchPreferences(); }}
            className="px-4 py-2 rounded-lg border border-edge text-sm text-content-primary hover:bg-surface-secondary transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  // Scoped view: show only the triggering category
  if (scopedView && scopedCategory && preferences.length > 0) {
    const focusPref = preferences[0];
    return (
      <div className="min-h-screen bg-surface-primary">
        <div className="w-full max-w-md mx-auto px-6 py-12">
          <div className="flex justify-center mb-8">
            <Logo size="lg" />
          </div>

          <div className="space-y-6">
            <div className="rounded-xl border border-edge bg-surface-secondary p-6">
              <h2 className="text-lg font-medium text-content-primary mb-2">
                {CATEGORY_LABELS[focusPref.category] ?? focusPref.category} emails
              </h2>
              <p className="text-sm text-content-secondary mb-4">
                Currently: {focusPref.emailFrequency === 'immediate' ? 'Sent immediately' : `${focusPref.emailFrequency} digest`}
              </p>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => toggleCategory(focusPref.category, true)}
                  disabled={saving[focusPref.category] === 'saving' || !focusPref.emailEnabled}
                  className="px-4 py-2 rounded-lg bg-danger/10 text-danger text-sm font-medium hover:bg-danger/20 transition-colors disabled:opacity-50"
                >
                  {saving[focusPref.category] === 'saving' ? 'Saving...' : 'Turn off'}
                </button>
                <button
                  onClick={async () => {
                    setSaving((s) => ({ ...s, [focusPref.category]: 'saving' }));
                    try {
                      const res = await fetch(
                        `${API_URL}/api/unsubscribe/${normalizedToken}/category/${focusPref.category}/frequency/daily_digest`,
                        { method: 'POST' },
                      );
                      if (!res.ok) throw new Error();
                      setPreferences((prefs) =>
                        prefs.map((p) =>
                          p.category === focusPref.category ? { ...p, emailFrequency: 'daily_digest' } : p,
                        ),
                      );
                      setSaving((s) => ({ ...s, [focusPref.category]: 'saved' }));
                      toast.success('Switched to daily digest', { duration: 3000 });
                    } catch {
                      setSaving((s) => ({ ...s, [focusPref.category]: 'error' }));
                    }
                  }}
                  disabled={saving[focusPref.category] === 'saving' || focusPref.emailFrequency === 'daily_digest'}
                  className="px-4 py-2 rounded-lg bg-surface-tertiary text-content-secondary text-sm font-medium hover:bg-surface-tertiary/80 transition-colors disabled:opacity-50"
                >
                  Get a daily summary instead
                </button>
              </div>
              {saving[focusPref.category] === 'saved' && (
                <p className="mt-3 text-sm text-success flex items-center gap-1.5">
                  <Check className="w-4 h-4" /> Done. You can re-enable anytime in Settings.
                </p>
              )}
            </div>
            <p className="text-xs text-content-tertiary text-center">
              Want to manage all preferences?{' '}
              <a href="/login?redirect=/settings?tab=notifications" className="text-accent hover:underline">
                Sign in to Settings
              </a>
            </p>
          </div>
        </div>
        <Toaster
          theme="dark"
          position="top-center"
          toastOptions={{
            className: 'bg-surface-secondary border-edge text-content-primary text-sm',
          }}
        />
      </div>
    );
  }

  // Legacy flow: no ?c= param — one-click unsubscribe-all for CAN-SPAM compliance
  if (!categoryParam) {
    return (
      <div className="min-h-screen bg-surface-primary">
        <div className="w-full max-w-md mx-auto px-6 py-12">
          <div className="flex justify-center mb-8">
            <Logo size="lg" />
          </div>

          <div className="text-center space-y-6">
            <div className="rounded-xl border border-edge bg-surface-secondary p-6 space-y-4">
              <h2 className="text-lg font-medium text-content-primary">
                Unsubscribe from all emails
              </h2>
              <p className="text-sm text-content-secondary">
                This will turn off all email notifications from TinyOps.
                You can re-enable them anytime by signing in.
              </p>
              <button
                onClick={unsubscribeAll}
                disabled={saving._all === 'saving' || bulkSuccess}
                className="px-4 py-2 rounded-lg bg-danger/10 text-danger text-sm font-medium hover:bg-danger/20 transition-colors disabled:opacity-50"
              >
                {saving._all === 'saving' ? 'Processing...' : 'Unsubscribe from all'}
              </button>
              {bulkSuccess && (
                <p className="text-sm text-success flex items-center justify-center gap-1.5">
                  <Check className="w-4 h-4" /> Done. All email notifications turned off.
                </p>
              )}
            </div>
            <p className="text-xs text-content-tertiary">
              Want granular control?{' '}
              <a href="/login?redirect=/settings?tab=notifications" className="text-accent hover:underline">
                Sign in for per-category preferences
              </a>
            </p>
          </div>
        </div>
        <Toaster
          theme="dark"
          position="top-center"
          toastOptions={{
            className: 'bg-surface-secondary border-edge text-content-primary text-sm',
          }}
        />
      </div>
    );
  }

  // Fallback: scoped view returned but no preferences matched the category
  return (
    <div className="min-h-screen bg-surface-primary">
      <div className="w-full max-w-md mx-auto px-6 py-12">
        <div className="flex justify-center mb-8">
          <Logo size="lg" />
        </div>

        <div className="flex items-center gap-2 mb-6">
          <Mail className="w-4 h-4 text-content-tertiary" />
          <h1 className="text-base font-medium text-content-primary">
            Manage your email preferences
          </h1>
        </div>

        {expiresAt && (
          <div className="flex items-center gap-2 rounded-md bg-surface-secondary/50 px-3 py-2 mb-4">
            <Clock className="h-3.5 w-3.5 text-content-tertiary" />
            <span className="text-xs text-content-secondary">
              This link expires {new Date(expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
            </span>
          </div>
        )}

        {isRateLimited && (
          <div
            role="alert"
            aria-live="assertive"
            className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3 mb-4 animate-in fade-in slide-in-from-top-2 duration-300"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-amber-500" />
                <span className="text-sm text-content-secondary">
                  Too many changes at once.
                </span>
              </div>
              <span
                className="text-sm font-mono text-amber-500"
                aria-live="polite"
                aria-label={`Try again in ${cooldownSeconds} seconds`}
              >
                {cooldownSeconds}s
              </span>
            </div>
            <p className="text-xs text-content-tertiary mt-1">
              You can make up to 20 preference changes per minute.
            </p>
          </div>
        )}

        <div className="space-y-3">
          {preferences.map((pref) => (
            <motion.div
              key={pref.category}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                if (!pref.mandatory && !isRateLimited && saving[pref.category] !== 'saving') {
                  toggleCategory(pref.category, pref.emailEnabled);
                }
              }}
              animate={{
                backgroundColor: saving[pref.category] === 'saved'
                  ? 'rgba(16, 185, 129, 0.04)'
                  : 'transparent',
              }}
              transition={{
                duration: saving[pref.category] === 'saved'
                  ? (prefersReducedMotion ? 0 : 0.15)
                  : (prefersReducedMotion ? 0 : 0.6),
                ease: 'easeOut',
              }}
              role="presentation"
              className="flex items-center justify-between p-4 rounded-lg border border-edge bg-surface-secondary cursor-pointer min-h-[44px]"
            >
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-content-primary">
                  {CATEGORY_LABELS[pref.category] ?? pref.category}
                </div>
                {pref.mandatory && (
                  <div className="flex items-center gap-1 mt-1">
                    <Lock className="w-3 h-3 text-content-tertiary" />
                    <span className="text-2xs text-content-tertiary">
                      Always on — protects your account
                    </span>
                  </div>
                )}
                <AnimatePresence>
                  {saving[pref.category] === 'error' && (
                    <motion.span
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: prefersReducedMotion ? 0 : 0.25 }}
                      className="text-2xs text-danger mt-1 block"
                    >
                      Couldn&apos;t update. Try again.
                    </motion.span>
                  )}
                </AnimatePresence>
                <AnimatePresence>
                  {saving[pref.category] === 'saved' && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: prefersReducedMotion ? 0 : 0.25 }}
                      className="flex items-center gap-2 mt-1 text-2xs text-success"
                      role="status"
                      aria-live="polite"
                    >
                      <Check className="w-3 h-3" aria-hidden="true" />
                      <span>
                        {pref.emailEnabled ? 'Re-enabled' : 'Disabled'} — you can manage all preferences after
                        {' '}<a href="/login?redirect=/settings" className="underline">signing in</a>
                      </span>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="flex items-center gap-2 ml-4">
                {saving[pref.category] === 'saving' && (
                  <Loader2 className="w-3.5 h-3.5 text-content-tertiary animate-spin" />
                )}
                {saving[pref.category] === 'saved' && (
                  <Check className="w-3.5 h-3.5 text-success" />
                )}
                {saving[pref.category] === 'rate_limited' && (
                  <Clock className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                )}
                <button
                  role="switch"
                  aria-checked={pref.emailEnabled}
                  aria-label={`Toggle ${CATEGORY_LABELS[pref.category] ?? pref.category} email notifications`}
                  aria-disabled={isRateLimited || undefined}
                  disabled={pref.mandatory || saving[pref.category] === 'saving' || isRateLimited}
                  title={isRateLimited ? `Try again in ${cooldownSeconds}s` : undefined}
                  onClick={(e) => { e.stopPropagation(); toggleCategory(pref.category, pref.emailEnabled); }}
                  className={`relative inline-flex h-6 w-10 shrink-0 rounded-full transition-colors duration-200 ${
                    pref.mandatory || isRateLimited
                      ? 'bg-accent/30 cursor-not-allowed opacity-50'
                      : pref.emailEnabled
                        ? 'bg-accent cursor-pointer'
                        : 'bg-surface-tertiary cursor-pointer'
                  }`}
                >
                  <motion.span
                    className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow mt-0.5 ${
                      pref.emailEnabled ? 'translate-x-[18px]' : 'translate-x-0.5'
                    }`}
                    animate={{ x: pref.emailEnabled ? 18 : 2 }}
                    transition={prefersReducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 380, damping: 26, mass: 1.0 }
                    }
                  />
                </button>
              </div>
            </motion.div>
          ))}
        </div>

        {bulkSuccess && (
          <div className="rounded-lg border border-success/20 bg-success/5 p-4 text-sm text-content-secondary mt-4">
            <div className="flex items-center gap-2 mb-2">
              <Check className="w-4 h-4 text-success" />
              <span className="font-medium text-content-primary">All non-essential notifications disabled</span>
            </div>
            <p className="text-2xs text-content-tertiary">
              Security alerts remain active (required). You can re-enable any category above or in your notification settings.
            </p>
          </div>
        )}

        <div className="mt-6 pt-6 border-t border-edge">
          <button
            onClick={unsubscribeAll}
            disabled={saving._all === 'saving' || isRateLimited}
            className="w-full py-2.5 rounded-lg border border-edge text-sm text-content-secondary hover:text-content-primary hover:bg-surface-secondary transition-colors disabled:opacity-50"
          >
            {saving._all === 'saving' ? (
              <span className="flex items-center justify-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Updating...
              </span>
            ) : saving._all === 'saved' ? (
              <span className="flex items-center justify-center gap-2 text-success">
                <Check className="w-3.5 h-3.5" /> Updated
              </span>
            ) : (
              'Unsubscribe from all (except account security)'
            )}
          </button>
        </div>

        <p className="text-2xs text-content-tertiary text-center mt-8">
          You can also manage these in{' '}
          <a href="/login?redirect=/settings?tab=notifications" className="text-accent hover:underline">
            Settings
          </a>{' '}
          when logged in.
        </p>
      </div>
      <Toaster
        theme="dark"
        position="top-center"
        toastOptions={{
          className: 'bg-surface-secondary border-edge text-content-primary text-sm',
        }}
      />
    </div>
  );
}

export default function UnsubscribePage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-surface-primary flex flex-col items-center justify-center">
        <Loader2 className="w-5 h-5 animate-spin text-content-tertiary" />
        <p className="mt-2 text-sm text-content-tertiary">Loading your preferences...</p>
      </div>
    }>
      <UnsubscribePageInner />
    </Suspense>
  );
}
