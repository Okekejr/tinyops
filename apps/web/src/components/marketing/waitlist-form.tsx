'use client';

import { useEffect, useState, useRef } from 'react';
import gsap from 'gsap';
import { ArrowRight, Mail, Check, ExternalLink, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { safeLocalStorage } from '@/lib/safe-storage';

type FormState = 'idle' | 'submitting' | 'success' | 'error' | 'rate-limited';

const STORAGE_KEY = 'tinyops-waitlist-v2';
const SOCIAL_PROOF_THRESHOLD = 50;

function trackEvent(event: string) {
  if (typeof window !== 'undefined' && 'gtag' in window) {
    (window as unknown as { gtag: (cmd: string, event: string, params: Record<string, string>) => void }).gtag('event', event, { event_category: 'waitlist' });
  }
}

interface WaitlistFormProps {
  reducedMotion: boolean;
}

export function WaitlistForm({ reducedMotion }: WaitlistFormProps) {
  const [formState, setFormState] = useState<FormState>('idle');
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [signupCount, setSignupCount] = useState<number | null>(null);
  const [isReturning, setIsReturning] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [showUnsubscribed, setShowUnsubscribed] = useState(false);

  const [showRetryLink, setShowRetryLink] = useState(false);

  const cardRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const successRef = useRef<HTMLDivElement>(null);
  const successHeadingRef = useRef<HTMLHeadingElement>(null);
  const hasFocusedRef = useRef(false);
  const submittingRef = useRef(false);
  const honeypotRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setHydrated(true);
    trackEvent('waitlist_page_view');

    const stored = safeLocalStorage.getItem(STORAGE_KEY);
    if (stored) {
      setIsReturning(true);
      setFormState('success');
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('unsubscribed') === 'true') {
      safeLocalStorage.removeItem(STORAGE_KEY);
      setIsReturning(false);
      setFormState('idle');
      setShowUnsubscribed(true);
      window.history.replaceState({}, '', '/waitlist');
    }
  }, []);

  useEffect(() => {
    fetch('/api/waitlist/count')
      .then((res) => res.json())
      .then((data) => setSignupCount(data.count))
      .catch(() => { void 0; });
  }, []);

  useEffect(() => {
    if (formState !== 'success' || !cardRef.current) return;

    if (!reducedMotion && !isReturning) {
      const ctx = gsap.context(() => {
        const tl = gsap.timeline();
        if (formRef.current) {
          tl.to(formRef.current, { opacity: 0, y: -10, duration: 0.3, ease: 'power2.in', onComplete: () => { if (formRef.current) formRef.current.style.display = 'none'; } });
        }
        if (successRef.current) {
          tl.fromTo(successRef.current, { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.5, ease: 'power3.out' }, formRef.current ? '-=0.1' : '0');
        }
      }, cardRef);

      const timer = setTimeout(() => {
        successHeadingRef.current?.focus();
      }, 600);

      return () => { ctx.revert(); clearTimeout(timer); };
    } else if (!isReturning) {
      if (formRef.current) formRef.current.style.display = 'none';
      setTimeout(() => successHeadingRef.current?.focus(), 100);
    }
  }, [formState, isReturning, reducedMotion]);

  useEffect(() => {
    if (formState === 'success') {
      const timer = setTimeout(() => setShowRetryLink(true), 8000);
      return () => clearTimeout(timer);
    }
    setShowRetryLink(false);
  }, [formState]);

  const validateEmail = (value: string): string => {
    if (!value) return '';
    const trimmed = value.trim();
    if (!trimmed.includes('@')) return 'Enter a valid email address';
    const [local, domain] = trimmed.split('@');
    if (!local || !domain || !domain.includes('.')) return 'Enter a valid email address';
    if (/\.\./.test(domain)) return 'Remove the extra dot in your email domain';
    const tld = domain.split('.').pop() || '';
    if (tld.length < 2) return 'Your email domain looks incomplete (e.g., .co, .com)';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) return 'Enter a valid email address';
    return '';
  };

  const getAttribution = () => {
    if (typeof window === 'undefined') return { source: 'direct' };
    const params = new URLSearchParams(window.location.search);

    const stored = safeLocalStorage.getItem('tinyops_attribution');
    if (stored) {
      try { return JSON.parse(stored); } catch { /* fall through */ }
    }

    const attribution = {
      source: params.get('utm_source') || params.get('ref') || 'waitlist-page',
      medium: params.get('utm_medium') || undefined,
      campaign: params.get('utm_campaign') || undefined,
    };

    if (params.get('utm_source') || params.get('ref')) {
      safeLocalStorage.setItem('tinyops_attribution', JSON.stringify(attribution));
    }

    return attribution;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;

    const validationError = validateEmail(email);
    if (validationError) {
      setEmailError(validationError);
      return;
    }

    submittingRef.current = true;
    setErrorMessage('');
    setEmailError('');
    setFormState('submitting');
    trackEvent('waitlist_form_submit');

    try {
      const honeypotField = (e.target as HTMLFormElement).querySelector<HTMLInputElement>('[name="fax_number"]');
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          source: getAttribution().source,
          honeypot: honeypotField?.value || '',
        }),
      });

      if (res.status === 429) {
        const data = await res.json().catch(() => ({}));
        setFormState('rate-limited');
        setErrorMessage(data.error || 'Too many attempts. Try again in a few minutes.');
        return;
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setFormState('error');
        setErrorMessage(data.error || 'Something went wrong. Please try again.');
        return;
      }

      const data = await res.json();
      setSignupCount(data.count);
      setFormState('success');
      trackEvent('waitlist_signup_success');
      safeLocalStorage.setItem(STORAGE_KEY, 'true');
    } catch {
      setFormState('error');
      setErrorMessage('Network error. Please check your connection and try again.');
    } finally {
      submittingRef.current = false;
    }
  };

  const shareOnX = () => {
    const text = encodeURIComponent(
      "I just signed up for early access to @dylanokeks — the enforcement layer for your dev stack. Check it out:"
    );
    const url = encodeURIComponent('https://tinyops.cc/waitlist');
    window.open(`https://x.com/intent/tweet?text=${text}&url=${url}`, '_blank', 'noopener');
  };

  const shareOnLinkedIn = () => {
    const url = encodeURIComponent('https://tinyops.cc/waitlist');
    window.open(`https://www.linkedin.com/sharing/share-offsite/?url=${url}`, '_blank', 'noopener');
  };

  if (!hydrated) {
    return (
      <div className="relative w-full max-w-md" id="waitlist-form">
        <div className="relative z-10 rounded-xl border border-edge/30 bg-surface-secondary/80 backdrop-blur-md p-6 md:p-8 min-h-[220px] animate-shimmer" />
      </div>
    );
  }

  return (
    <div ref={cardRef} data-animate="card" className="relative w-full max-w-md" id="waitlist-form">
      {!reducedMotion && <div className="api-key-card-border" aria-hidden="true" />}

      <div className="relative z-10 rounded-xl border border-edge/30 bg-surface-secondary/80 backdrop-blur-md p-6 md:p-8">
        <div ref={successRef} className="flex flex-col items-center text-center" style={{ display: formState === 'success' ? undefined : 'none', opacity: isReturning ? 1 : 0 }} aria-live="polite">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 border border-accent/20 mb-4">
            <Check className="h-6 w-6 text-accent" aria-hidden="true" />
          </div>

          <h2
            ref={successHeadingRef}
            tabIndex={-1}
            className="text-lg font-semibold text-content-primary mb-2 outline-none"
          >
            {isReturning ? "You're already on the list!" : "You're on the list."}
          </h2>

          <p className="text-sm text-content-tertiary mb-6">
            {isReturning
              ? "We'll email you when TinyOps launches. Thanks for your patience."
              : "We'll send you an invite when we launch (targeting the coming weeks). Check your inbox for a confirmation. (Check spam if you don't see it.)"}
          </p>

          <div className="flex gap-3 w-full">
            <Button
              variant="secondary"
              size="sm"
              className="flex-1"
              onClick={shareOnX}
              aria-label="Share on X (opens in new tab)"
            >
              Share on X
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="flex-1"
              onClick={shareOnLinkedIn}
              aria-label="Share on LinkedIn (opens in new tab)"
              title="Tip: paste 'I just joined the TinyOps waitlist — the enforcement layer for your dev stack' in the compose window"
            >
              Share on LinkedIn
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          <button
            type="button"
            className="text-xs text-content-tertiary/70 hover:text-content-secondary underline underline-offset-2 mt-5 transition-colors"
            style={{ opacity: showRetryLink ? 1 : 0, pointerEvents: showRetryLink ? 'auto' : 'none', transition: 'opacity 0.3s ease' }}
            tabIndex={showRetryLink ? 0 : -1}
            aria-hidden={!showRetryLink}
            onClick={async () => {
              if (honeypotRef.current) honeypotRef.current.value = '';
              safeLocalStorage.removeItem(STORAGE_KEY);
              if (!reducedMotion && successRef.current && formRef.current) {
                await gsap.to(successRef.current, { opacity: 0, y: -10, duration: 0.2 });
                formRef.current.style.display = '';
                formRef.current.style.opacity = '0';
                setFormState('idle');
                gsap.to(formRef.current, { opacity: 1, y: 0, duration: 0.3, delay: 0.05 });
              } else {
                setFormState('idle');
              }
            }}
          >
            {isReturning ? "Never received a confirmation? Try signing up again" : "Still waiting? Try again"}
          </button>
          {showRetryLink && (
            <p className="text-xs text-content-tertiary/50 mt-1">
              Or email <a href="mailto:hello@tinyops.cc" className="underline">hello@tinyops.cc</a> to join directly.
            </p>
          )}
        </div>

        <div style={{ display: formState === 'success' ? 'none' : undefined }}>
          {showUnsubscribed && (
            <p className="text-sm text-content-secondary text-center mb-4" role="status">
              You&apos;ve been removed from the waitlist. Changed your mind? Sign up again below.
            </p>
          )}
          <form ref={formRef} onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate aria-busy={formState === 'submitting'}>
            <div className="absolute opacity-0 h-0 overflow-hidden pointer-events-none" aria-hidden="true">
              <input
                ref={honeypotRef}
                type="text"
                name="fax_number"
                tabIndex={-1}
                autoComplete="off"
                data-1p-ignore
                data-lpignore="true"
              />
            </div>

            <Input
              size="lg"
              type="email"
              label="Email"
              placeholder="you@company.com"
              leftIcon={<Mail className="h-4 w-4" />}
              value={email}
              onChange={(e) => { setEmail(e.target.value); if (emailError) setEmailError(''); }}
              onFocus={() => { if (!hasFocusedRef.current) { hasFocusedRef.current = true; trackEvent('waitlist_form_focus'); } }}
              onBlur={() => setEmailError(validateEmail(email))}
              error={emailError}
              disabled={formState === 'submitting'}
              required
              className="w-full"
            />

            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full"
              loading={formState === 'submitting'}
              disabled={formState === 'submitting' || !email.trim()}
            >
              {formState === 'submitting' ? 'Joining...' : 'Join the waitlist'}
              {formState !== 'submitting' && <ArrowRight className="h-4 w-4" />}
            </Button>

            <span className="hidden md:flex items-center justify-center gap-1 text-2xs text-content-tertiary -mt-2">
              <kbd className="px-1 py-0.5 rounded border border-edge text-[10px] font-mono">Enter</kbd>
              to submit
            </span>

            {formState === 'rate-limited' && (
              <div className="flex items-center gap-2 rounded-md bg-status-warning-subtle border border-status-warning/20 px-3 py-2" role="alert">
                <Clock className="h-3.5 w-3.5 text-status-warning shrink-0" />
                <p className="text-xs text-status-warning">{errorMessage}</p>
              </div>
            )}

            {formState === 'error' && (
              <p className="text-sm text-status-danger text-center" role="alert">
                {errorMessage}
              </p>
            )}

            <p className="text-xs text-content-tertiary text-center">
              By signing up, you agree to receive TinyOps launch updates. No spam, ever. Unsubscribe anytime.{' '}
              <a href="/privacy" className="underline underline-offset-2 hover:text-content-secondary transition-colors">
                Privacy policy
              </a>
            </p>
          </form>
        </div>
      </div>

      <div data-animate="social-proof" className="mt-5 text-center">
        {signupCount !== null && signupCount >= SOCIAL_PROOF_THRESHOLD ? (
          <p className="text-sm text-content-tertiary">
            Join{' '}
            <span className="font-mono font-semibold text-content-primary">
              {signupCount.toLocaleString()}
            </span>
            {' '}engineers waiting for early access
          </p>
        ) : (
          <p className="text-sm text-content-tertiary flex items-center gap-2 justify-center">
            <span className="flex h-1.5 w-1.5 rounded-full bg-accent animate-pulse" aria-hidden="true" />
            Be one of the first to get early access
          </p>
        )}
      </div>
    </div>
  );
}
