'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AuthErrorAlert } from '../../_components/auth-error-alert';
import { validateEmail } from '@/lib/validators';

interface ForgotPasswordFormProps {
  githubEnabled: boolean;
}

export function ForgotPasswordForm({ githubEnabled }: ForgotPasswordFormProps) {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [showHint, setShowHint] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendCount, setResendCount] = useState(0);
  const [resendError, setResendError] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [shouldSelectEmail, setShouldSelectEmail] = useState(false);
  const cooldownRef = useRef(0);
  const successRef = useRef<HTMLHeadingElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const shouldReduceMotion = useReducedMotion();

  const emailValid = validateEmail(email);

  useEffect(() => {
    cooldownRef.current = resendCooldown;
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => {
      setResendCooldown((c) => c - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (!submitted) return;
    const timer = setTimeout(() => setShowHint(true), 12000);
    return () => clearTimeout(timer);
  }, [submitted]);

  useEffect(() => {
    if (submitted && successRef.current) {
      successRef.current.focus();
    }
  }, [submitted]);

  useEffect(() => {
    if (shouldSelectEmail && !submitted && emailInputRef.current) {
      const timer = setTimeout(() => {
        emailInputRef.current?.focus();
        emailInputRef.current?.select();
        setShouldSelectEmail(false);
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [shouldSelectEmail, submitted]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailValid || loading) return;
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        if (res.status === 429) {
          setError('Too many requests. Please wait a few minutes and try again.');
        } else {
          setError('Something went wrong on our end. Please try again.');
        }
        return;
      }
      setSubmitted(true);
    } catch {
      setError('Connection failed. Check your network and try again.');
    } finally {
      setLoading(false);
    }
  };

  const resendingRef = useRef(false);
  const handleResend = useCallback(async () => {
    if (cooldownRef.current > 0 || resendingRef.current) return;
    resendingRef.current = true;
    setResendError(false);
    setResendLoading(true);

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) throw new Error('resend_failed');
      setResendCount((c) => c + 1);
      setResendCooldown(30);
    } catch {
      setResendError(true);
    } finally {
      resendingRef.current = false;
      setResendLoading(false);
    }
  }, [email]);

  const handleTryDifferentEmail = () => {
    setSubmitted(false);
    setShowHint(false);
    setResendCount(0);
    setResendCooldown(0);
    setResendError(false);
    setShouldSelectEmail(true);
  };

  const mailLink = (() => {
    const domain = email.split('@')[1];
    const links: Record<string, { label: string; url: string }> = {
      'gmail.com': { label: 'Open Gmail', url: 'https://mail.google.com/#search/from%3Anoreply%40tinyops.cc+subject%3Areset+newer_than%3A1h' },
      'outlook.com': { label: 'Open Outlook', url: 'https://outlook.live.com' },
      'hotmail.com': { label: 'Open Outlook', url: 'https://outlook.live.com' },
      'yahoo.com': { label: 'Open Yahoo Mail', url: 'https://mail.yahoo.com' },
    };
    return links[domain] ?? null;
  })();

  const slideVariants = shouldReduceMotion
    ? { enter: { opacity: 0 }, center: { opacity: 1 }, exit: { opacity: 0 } }
    : {
        enter: (direction: number) => ({ opacity: 0, x: direction * 20 }),
        center: { opacity: 1, x: 0 },
        exit: (direction: number) => ({ opacity: 0, x: direction * -20 }),
      };

  const statusText = submitted ? `Check your inbox. We sent a reset link to ${email}.` : '';

  return (
    <>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {statusText}
      </div>

      <AnimatePresence mode="wait" custom={1}>
        {submitted ? (
          <motion.div
            key="success"
            custom={1}
            variants={slideVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: shouldReduceMotion ? 0 : 0.25 }}
          >
            <div className="text-center">
              <div className="relative mx-auto mb-5 h-14 w-14">
                {!shouldReduceMotion && (
                  <motion.div
                    initial={{ scale: 0.8, opacity: 0.6 }}
                    animate={{ scale: 1.8, opacity: 0 }}
                    transition={{ duration: 0.8, ease: 'easeOut' }}
                    className="absolute inset-0 rounded-full bg-accent/20"
                  />
                )}
                <motion.div
                  initial={shouldReduceMotion ? { opacity: 0 } : { scale: 0.9, opacity: 0 }}
                  animate={shouldReduceMotion ? { opacity: 1 } : { scale: 1, opacity: 1 }}
                  transition={shouldReduceMotion ? { duration: 0 } : { delay: 0.1, type: 'spring', stiffness: 200, damping: 15 }}
                  className="relative flex h-14 w-14 items-center justify-center rounded-full bg-accent/10 ring-1 ring-inset ring-accent/15"
                >
                  <Mail className="h-5 w-5 text-accent" />
                </motion.div>
              </div>

              <h1
                ref={successRef}
                tabIndex={-1}
                className="text-xl font-semibold text-content-primary tracking-tight mb-2 outline-none"
              >
                Check your inbox
              </h1>
              <p className="text-sm text-content-tertiary mb-5">
                We sent a reset link to <span className="text-content-secondary font-medium">{email}</span>
              </p>

              <div className="text-xs text-content-tertiary space-y-1 mb-5">
                <p>The link expires in 1 hour. Check your spam folder if you don&apos;t see it.</p>
              </div>

              {mailLink && (
                <a
                  href={mailLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-xs text-accent hover:text-accent-muted transition-colors mb-4"
                  aria-label={`${mailLink.label} (opens in new tab)`}
                >
                  {mailLink.label} &rarr;
                </a>
              )}

              <div className="mb-5 space-y-2">
                {resendError && (
                  <p className="text-xs text-danger">Resend failed. Check your connection and try again.</p>
                )}
                {resendCount >= 5 ? (
                  <p className="text-xs text-content-tertiary">
                    Still not receiving emails? We&apos;re here to help.{' '}
                    <a
                      href={`mailto:support@tinyops.cc?subject=Password%20Reset%20Not%20Working&body=I%20tried%20to%20reset%20my%20password%20for%20${encodeURIComponent(email)}%20but%20didn't%20receive%20the%20email%20after%20multiple%20attempts.`}
                      className="text-accent hover:underline"
                    >
                      Contact support
                    </a>
                  </p>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleResend}
                    loading={resendLoading}
                    aria-disabled={resendCooldown > 0 || undefined}
                    className={resendCooldown > 0 ? 'pointer-events-none opacity-40' : ''}
                  >
                    <span aria-live="polite">
                      {resendCooldown > 0
                        ? `Resend available in ${resendCooldown}s`
                        : 'Resend reset email'}
                    </span>
                  </Button>
                )}

                <button
                  onClick={handleTryDifferentEmail}
                  className="block mx-auto text-xs text-content-tertiary hover:text-content-secondary transition-colors"
                >
                  Wrong email? Try a different one
                </button>
              </div>

              <AnimatePresence>
                {showHint && githubEnabled && (
                  <motion.p
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="text-xs text-content-tertiary mb-5"
                  >
                    If you signed up with GitHub, no password reset is needed.{' '}
                    <Link href="/login" className="text-accent hover:underline">Sign in with GitHub</Link>.
                  </motion.p>
                )}
              </AnimatePresence>

              <Link
                href="/login"
                className="text-sm text-content-tertiary hover:text-content-secondary transition-colors font-medium inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to sign in
              </Link>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="form"
            custom={-1}
            variants={slideVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: shouldReduceMotion ? 0 : 0.25 }}
          >
            <div className="text-center mb-8">
              <h1 className="text-xl font-semibold text-content-primary tracking-tight">Reset your password</h1>
              <p className="text-sm text-content-tertiary mt-1">Enter your email and we&apos;ll send a reset link</p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="email-input" className="text-xs font-medium text-content-secondary">
                  Email
                </label>
                <input
                  ref={emailInputRef}
                  id="email-input"
                  type="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setError(''); }}
                  placeholder="you@example.com"
                  required
                  autoFocus
                  aria-describedby={error ? 'email-error' : undefined}
                  className="w-full h-11 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                />
              </div>

              {error && (
                <AuthErrorAlert>
                  <p id="email-error" className="text-xs text-danger">{error}</p>
                </AuthErrorAlert>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={!emailValid} loading={loading} rightIcon={<ArrowRight className="h-4 w-4" />}>
                Send reset link
              </Button>
            </form>

            <p className="text-center text-sm text-content-tertiary mt-6">
              <Link href="/login" className="text-accent hover:text-accent-muted transition-colors font-medium inline-flex items-center gap-1.5">
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to sign in
              </Link>
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
