'use client';

import { Suspense, useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Eye, EyeOff, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AuthErrorAlert } from '../_components/auth-error-alert';
import { PASSWORD_MIN_LENGTH } from '@/lib/auth-constants';
import { cn } from '@/lib/utils';
import { logger } from '@/lib/logger';

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={
      <div className="animate-pulse text-sm text-content-tertiary">Loading...</div>
    }>
      <ResetPasswordForm />
    </Suspense>
  );
}

function ResetPasswordForm() {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const shouldReduceMotion = useReducedMotion();
  const [resendEmail, setResendEmail] = useState('');
  const [resendLoading, setResendLoading] = useState(false);
  const [resendSent, setResendSent] = useState(false);
  const [resendError, setResendError] = useState(false);
  const [redirectCancelled, setRedirectCancelled] = useState(false);
  const redirectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();
  const searchParams = useSearchParams();
  const tokenRef = useRef(searchParams.get('token'));
  const token = tokenRef.current;

  const passwordChecks = [
    { label: '8+ characters', met: password.length >= PASSWORD_MIN_LENGTH },
    { label: 'Number', met: /\d/.test(password) },
    { label: 'Uppercase', met: /[A-Z]/.test(password) },
    { label: 'Special character', met: /[^A-Za-z0-9]/.test(password) },
  ];
  const formValid = passwordChecks.every((c) => c.met);

  useEffect(() => {
    if (!success || redirectCancelled) return;
    redirectTimer.current = setTimeout(() => {
      router.push('/login');
    }, 5000);
    return () => {
      if (redirectTimer.current) clearTimeout(redirectTimer.current);
    };
  }, [success, redirectCancelled, router]);

  useEffect(() => {
    if (success && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('token');
      window.history.replaceState({}, '', url.toString());
    }
  }, [success]);

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resendEmail) return;
    setResendLoading(true);
    setResendError(false);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: resendEmail }),
      });
      if (!res.ok) throw new Error('resend_failed');
      setResendSent(true);
    } catch {
      setResendError(true);
    } finally {
      setResendLoading(false);
    }
  };

  if (!token) {
    return (
      <div className="text-center" role="status">
        <h1 className="text-xl font-semibold text-content-primary tracking-tight mb-2">Invalid link</h1>
        <p className="text-sm text-content-tertiary mb-6">
          This reset link appears incomplete. Try clicking the link again directly from your email, or request a new one.
        </p>
        <Link href="/forgot-password">
          <Button variant="secondary" size="md">Request a new link</Button>
        </Link>
      </div>
    );
  }

  if (success) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="text-center"
        role="status"
        onMouseDown={() => setRedirectCancelled(true)}
      >
        <motion.div
          initial={shouldReduceMotion ? { opacity: 0 } : { scale: 0.8, opacity: 0 }}
          animate={shouldReduceMotion ? { opacity: 1 } : { scale: 1, opacity: 1 }}
          transition={shouldReduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 200, damping: 20 }}
          className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 ring-1 ring-inset ring-accent/15"
        >
          <Check className="h-5 w-5 text-accent" />
        </motion.div>
        <h1 className="text-xl font-semibold text-content-primary tracking-tight mb-2">
          Password updated
        </h1>
        <p className="text-sm text-content-tertiary mb-6">
          {redirectCancelled
            ? 'Your password has been changed.'
            : "You'll be redirected to sign in shortly."}
        </p>
        <Link href="/login" onClick={() => setRedirectCancelled(true)}>
          <Button size="lg">Sign in now</Button>
        </Link>
      </motion.div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formValid) return;
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenRef.current, password }),
      });

      if (!res.ok) {
        const data = await res.json().catch((err) => { logger.error('Failed to parse reset-password response', { err }); return {}; });
        if (data.code === 'TOKEN_EXPIRED') {
          setError('This reset link has expired.');
        } else if (data.code === 'TOKEN_USED') {
          setError('This reset link has already been used.');
        } else {
          setError('Invalid or expired reset link.');
        }
        return;
      }

      setSuccess(true);
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="text-center mb-8">
        <h1 className="text-xl font-semibold text-content-primary tracking-tight">Set new password</h1>
        <p className="text-sm text-content-tertiary mt-1">Choose a strong password for your account</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4" aria-busy={loading}>
        <div className="space-y-1.5">
          <label htmlFor="password-input" className="text-xs font-medium text-content-secondary">New password</label>
          <div className="relative">
            <input
              id="password-input"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => { setPassword(e.target.value); setError(''); }}
              placeholder="Create a new password"
              required
              autoFocus
              autoComplete="new-password"
              className="w-full h-11 px-3 pr-10 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-2.5 text-content-tertiary hover:text-content-secondary transition-colors"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {password.length > 0 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              className="pt-2"
            >
              <div
                className="flex items-center gap-1"
                role="progressbar"
                aria-label={`Password strength: ${passwordChecks.filter(c => c.met).length} of ${passwordChecks.length} requirements met`}
                aria-valuenow={passwordChecks.filter(c => c.met).length}
                aria-valuemin={0}
                aria-valuemax={passwordChecks.length}
              >
                {passwordChecks.map((check, i) => (
                  <div
                    key={i}
                    className={cn(
                      "h-1 flex-1 rounded-full transition-colors duration-200",
                      check.met ? "bg-accent" : "bg-edge"
                    )}
                  />
                ))}
                <span className="text-2xs text-content-tertiary ml-2 tabular-nums">
                  {passwordChecks.filter(c => c.met).length}/{passwordChecks.length}
                </span>
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2">
                {passwordChecks.map((check) => (
                  <span key={check.label} className={cn(
                    "text-2xs flex items-center gap-1 transition-colors",
                    check.met ? "text-content-secondary" : "text-content-tertiary/50"
                  )}>
                    <Check className={cn("h-2.5 w-2.5", check.met ? "text-accent" : "text-content-tertiary/30")} />
                    {check.label}
                  </span>
                ))}
              </div>
            </motion.div>
          )}
        </div>

        {error && (
          <AuthErrorAlert>
            <p className="text-xs text-danger">{error}</p>
            {(error.includes('expired') || error.includes('used') || error.includes('Invalid')) && (
              <div className="mt-3">
                {resendSent ? (
                  <p className="text-xs text-content-secondary">Reset link sent. Check your email.</p>
                ) : resendError ? (
                  <p className="text-xs text-danger">Failed to resend. Check your connection and try again.</p>
                ) : (
                  <form onSubmit={handleResend} className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="email"
                      value={resendEmail}
                      onChange={(e) => setResendEmail(e.target.value)}
                      placeholder="Enter your email"
                      className="flex-1 h-8 px-2.5 rounded-md bg-surface-secondary border border-edge text-xs text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-1 focus:ring-accent/30"
                    />
                    <Button type="submit" variant="secondary" size="sm" disabled={resendLoading || !resendEmail}>
                      {resendLoading ? '...' : 'Resend'}
                    </Button>
                  </form>
                )}
              </div>
            )}
          </AuthErrorAlert>
        )}

        <Button type="submit" size="lg" className="w-full" disabled={!formValid} loading={loading} rightIcon={<ArrowRight className="h-4 w-4" />}>
          Update password
        </Button>
      </form>

      <p className="text-center text-sm text-content-tertiary mt-6">
        <Link href="/login" className="text-accent hover:text-accent-muted transition-colors font-medium">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
