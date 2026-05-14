'use client';

import { useState, useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Key, Lock, Bell, Check, ArrowRight, AlertCircle } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const NOTIFY_STORAGE_KEY = 'tinyops_api_key_notify';
const BANNER_DISMISS_KEY = 'tinyops_api_key_banner_dismissed';

const FEATURES = [
  'Scoped permissions (read / write / admin)',
  'Automatic rotation and expiry',
  'IP allowlisting',
];

const EXAMPLE_ROWS = [
  { name: 'CI Pipeline', prefix: 'sk_example_not_real_a1b2c3...', scope: 'write', created: 'Apr 12' },
  { name: 'Monitoring', prefix: 'sk_example_not_real_d4e5f6...', scope: 'read', created: 'Mar 28' },
  { name: 'Admin Script', prefix: 'sk_example_not_real_g7h8i9...', scope: 'admin', created: 'Feb 15' },
];

export function ApiKeyManager() {
  const { data: session } = useSession();
  const [notified, setNotified] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [notifyError, setNotifyError] = useState<string | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(true);
  const [inViewport, setInViewport] = useState(true);
  const cardRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const stored = localStorage.getItem(NOTIFY_STORAGE_KEY);
    if (stored) setNotified(true);
    const dismissed = localStorage.getItem(BANNER_DISMISS_KEY);
    if (!dismissed) setBannerDismissed(false);
  }, []);

  useEffect(() => {
    if (!cardRef.current || reducedMotion) return;
    const observer = new IntersectionObserver(
      ([entry]) => setInViewport(entry.isIntersecting),
      { threshold: 0.1 },
    );
    observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, [reducedMotion]);

  const handleNotify = async () => {
    if (notified || notifying) return;
    setNotifying(true);
    setNotifyError(null);

    try {
      const res = await fetch('/api/notify-interest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature: 'api-keys', email: session?.user?.email }),
      });
      if (!res.ok) throw new Error('Failed');
      localStorage.setItem(NOTIFY_STORAGE_KEY, 'true');
      setNotified(true);
    } catch {
      setNotifyError('Could not save preference. Try again.');
    } finally {
      setNotifying(false);
    }
  };

  const handleDismissBanner = () => {
    localStorage.setItem(BANNER_DISMISS_KEY, 'true');
    setBannerDismissed(true);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-content-primary">API Keys</h3>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/20 bg-accent/5 px-2.5 py-0.5 text-2xs font-medium text-accent">
          Coming soon
        </span>
      </div>

      {!bannerDismissed && (
        <div className="flex items-start gap-3 rounded-lg border border-edge bg-surface-secondary/50 p-3">
          <AlertCircle className="h-4 w-4 text-content-tertiary shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-xs text-content-secondary">
              Previously displayed API keys were preview placeholders and do not authenticate.
              Real API keys will be available when this feature launches.
            </p>
          </div>
          <button
            onClick={handleDismissBanner}
            className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <div
        ref={cardRef}
        className={cn(
          'relative max-w-lg mx-auto rounded-xl border border-edge bg-surface-secondary p-6 overflow-hidden',
          !reducedMotion && inViewport && 'api-key-card',
        )}
      >
        {!reducedMotion && inViewport && (
          <div className="api-key-card-border" aria-hidden="true" />
        )}

        <div className="relative z-10 flex flex-col items-center text-center">
          <div className="relative mb-4">
            <Key className="h-8 w-8 text-content-tertiary" />
            <Lock className="h-3.5 w-3.5 text-accent absolute -bottom-0.5 -right-1" />
          </div>

          <h4 className="text-sm font-semibold text-content-primary mb-2">
            Scoped API keys are on the way
          </h4>

          <ul className="text-xs text-content-secondary space-y-1.5 mb-5">
            {FEATURES.map((f) => (
              <li key={f} className="flex items-center gap-2">
                <Check className="h-3 w-3 text-accent shrink-0" />
                <span>{f}</span>
              </li>
            ))}
          </ul>

          {notified ? (
            <div className="flex items-center gap-2 text-xs text-content-secondary">
              <Check className="h-3.5 w-3.5 text-success" />
              <span>You&apos;ll be notified at {session?.user?.email} when API keys launch</span>
            </div>
          ) : (
            <>
              <Button
                size="md"
                className="w-full"
                onClick={handleNotify}
                loading={notifying}
                leftIcon={<Bell className="h-3.5 w-3.5" />}
              >
                Notify me when ready
              </Button>
              {notifyError && (
                <p className="text-2xs text-danger mt-2">{notifyError}</p>
              )}
            </>
          )}

          {notified && (
            <button
              onClick={() => {
                localStorage.removeItem(NOTIFY_STORAGE_KEY);
                setNotified(false);
              }}
              className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors mt-2"
            >
              Cancel notification
            </button>
          )}

          <a
            href="/docs/api"
            className="inline-flex items-center gap-1 text-2xs text-accent hover:underline mt-4"
          >
            Learn about the TinyOps API
            <ArrowRight className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Blurred preview table — purely decorative */}
      <div
        className="rounded-xl border border-edge overflow-hidden select-none"
        style={{ filter: 'blur(2px)', opacity: 0.3, pointerEvents: 'none' }}
        aria-hidden="true"
      >
        <div className="grid grid-cols-[1fr,180px,80px,80px] gap-2 px-4 py-2 text-2xs font-medium text-content-tertiary uppercase tracking-wider bg-surface-secondary/50 border-b border-edge">
          <span>Name</span>
          <span>Key</span>
          <span>Scope</span>
          <span>Created</span>
        </div>
        {EXAMPLE_ROWS.map((row) => (
          <div key={row.name} className="grid grid-cols-[1fr,180px,80px,80px] gap-2 items-center px-4 py-3 border-b border-edge/50 last:border-0">
            <span className="text-sm text-content-primary font-medium">{row.name}</span>
            <code className="text-xs font-mono text-content-tertiary truncate">{row.prefix}</code>
            <span className="text-xs text-content-tertiary capitalize">{row.scope}</span>
            <span className="text-xs text-content-tertiary">{row.created}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
