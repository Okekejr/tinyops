'use client';

import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import { Check, Loader2, AlertTriangle, Lock, Mail, Clock, Link2 } from 'lucide-react';
import { motion } from 'framer-motion';
import { Toaster, toast } from 'sonner';
import { Logo } from '@/components/brand/logo';
import { env } from '@/env';

const API_URL = env.NEXT_PUBLIC_API_URL;

interface Preference {
  category: string;
  emailEnabled: boolean;
  emailFrequency: string;
  mandatory: boolean;
}

const CATEGORY_LABELS: Record<string, string> = {
  security: 'Security alerts',
  billing: 'Payment issues',
  approvals: 'Approval requests',
  pr_health: 'PR Health digest',
  rule_alerts: 'Rule failure alerts',
  cost_guard: 'Cost Guard alerts',
  deploy_safety: 'Deploy Safety',
  integration_issues: 'Integration issues',
  policy_violations: 'Policy violations',
  team_updates: 'Team updates',
  system_alerts: 'System alerts',
};

function UnsubscribePageInner() {
  const { token } = useParams<{ token: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [preferences, setPreferences] = useState<Preference[]>([]);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<Record<string, 'saving' | 'saved' | 'error'>>({});
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [bulkSuccess, setBulkSuccess] = useState(false);
  const cooldownRef = useRef<NodeJS.Timeout | null>(null);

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

    router.replace(`/unsubscribe/${token}`, { scroll: false });
  }, [updatedParam, errorParam, router, token]);

  const fetchPreferences = useCallback(async () => {
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      setLoading(false);
      setError('malformed');
      return;
    }
    try {
      const res = await fetch(`${API_URL}/api/unsubscribe/${token}`);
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
      if (data.expiresAt) setExpiresAt(data.expiresAt);
    } catch {
      setError('network');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchPreferences();
  }, [fetchPreferences]);

  useEffect(() => {
    return () => { if (cooldownRef.current) clearInterval(cooldownRef.current); };
  }, []);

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

  const toggleCategory = async (category: string, currentEnabled: boolean) => {
    setSaving((s) => ({ ...s, [category]: 'saving' }));
    try {
      const endpoint = currentEnabled
        ? `${API_URL}/api/unsubscribe/${token}/category/${category}`
        : `${API_URL}/api/unsubscribe/${token}/category/${category}/enable`;
      const res = await fetch(endpoint, { method: 'POST' });
      if (res.status === 429) {
        handleRateLimitResponse(res);
        setSaving((s) => ({ ...s, [category]: undefined as any }));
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
      setTimeout(() => setSaving((s) => ({ ...s, [category]: undefined as any })), 1500);
    } catch {
      setSaving((s) => ({ ...s, [category]: 'error' }));
    }
  };

  const unsubscribeAll = async () => {
    setSaving((s) => ({ ...s, _all: 'saving' }));
    try {
      const res = await fetch(`${API_URL}/api/unsubscribe/${token}/all`, {
        method: 'POST',
      });
      if (res.status === 429) {
        handleRateLimitResponse(res);
        setSaving((s) => ({ ...s, _all: undefined as any }));
        return;
      }
      if (!res.ok) throw new Error();
      setPreferences((prefs) =>
        prefs.map((p) => (p.mandatory ? p : { ...p, emailEnabled: false })),
      );
      setBulkSuccess(true);
      setSaving((s) => ({ ...s, _all: 'saved' }));
      setTimeout(() => setSaving((s) => ({ ...s, _all: undefined as any })), 2000);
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
            <div
              key={pref.category}
              className="flex items-center justify-between p-4 rounded-lg border border-edge bg-surface-secondary"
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
                {saving[pref.category] === 'error' && (
                  <span className="text-2xs text-danger mt-1 block">
                    Couldn&apos;t update. Try again.
                  </span>
                )}
                {saving[pref.category] === 'saved' && (
                  <div className="flex items-center gap-2 mt-1 text-2xs text-success" role="status" aria-live="polite">
                    <Check className="w-3 h-3" aria-hidden="true" />
                    <span>
                      {pref.emailEnabled ? 'Re-enabled' : 'Disabled'} — you can manage all preferences after
                      {' '}<a href="/login?redirect=/settings" className="underline">signing in</a>
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 ml-4">
                {saving[pref.category] === 'saving' && (
                  <Loader2 className="w-3.5 h-3.5 text-content-tertiary animate-spin" />
                )}
                {saving[pref.category] === 'saved' && (
                  <Check className="w-3.5 h-3.5 text-success" />
                )}
                <button
                  role="switch"
                  aria-checked={pref.emailEnabled}
                  aria-label={`Toggle ${CATEGORY_LABELS[pref.category] ?? pref.category} email notifications`}
                  aria-disabled={isRateLimited || undefined}
                  disabled={pref.mandatory || saving[pref.category] === 'saving' || isRateLimited}
                  title={isRateLimited ? `Try again in ${cooldownSeconds}s` : undefined}
                  onClick={() => toggleCategory(pref.category, pref.emailEnabled)}
                  className={`relative inline-flex h-6 w-10 shrink-0 rounded-full transition-colors duration-200 ${
                    pref.mandatory || isRateLimited
                      ? 'bg-accent/30 cursor-not-allowed opacity-50'
                      : pref.emailEnabled
                        ? 'bg-accent cursor-pointer'
                        : 'bg-surface-tertiary cursor-pointer'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform duration-200 mt-0.5 ${
                      pref.emailEnabled ? 'translate-x-[18px]' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            </div>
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
