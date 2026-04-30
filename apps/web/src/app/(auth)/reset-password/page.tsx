'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion } from 'framer-motion';
import { ArrowRight, Eye, EyeOff, Check, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PASSWORD_MIN_LENGTH } from '@/lib/auth-constants';
import { cn } from '@/lib/utils';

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
  const [resendEmail, setResendEmail] = useState('');
  const [resendLoading, setResendLoading] = useState(false);
  const [resendSent, setResendSent] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token');

  const passwordChecks = [
    { label: '8+ characters', met: password.length >= PASSWORD_MIN_LENGTH },
    { label: 'Number', met: /\d/.test(password) },
    { label: 'Uppercase', met: /[A-Z]/.test(password) },
    { label: 'Special character', met: /[^A-Za-z0-9]/.test(password) },
  ];
  const formValid = password.length >= PASSWORD_MIN_LENGTH;

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resendEmail) return;
    setResendLoading(true);
    try {
      await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: resendEmail }),
      });
    } catch { /* ignore */ }
    setResendLoading(false);
    setResendSent(true);
  };

  if (!token) {
    return (
      <div className="text-center">
        <h1 className="text-xl font-semibold text-content-primary tracking-tight mb-2">Invalid link</h1>
        <p className="text-sm text-content-tertiary mb-6">This password reset link is missing or invalid.</p>
        <Link href="/forgot-password">
          <Button variant="secondary" size="md">Request a new link</Button>
        </Link>
      </div>
    );
  }

  if (success) {
    return (
      <div className="text-center">
        <h1 className="text-xl font-semibold text-content-primary tracking-tight mb-2">Password updated</h1>
        <p className="text-sm text-content-tertiary mb-6">Your password has been reset. You can now sign in.</p>
        <Link href="/login">
          <Button size="lg">Sign in</Button>
        </Link>
      </div>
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
        body: JSON.stringify({ token, password }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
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
              className="w-full h-10 px-3 pr-10 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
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
              <div className="flex items-center gap-1">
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
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-start gap-2 rounded-md border-l-4 border-danger bg-danger/5 px-3 py-2.5"
            role="alert"
            aria-live="polite"
          >
            <AlertCircle className="h-3.5 w-3.5 text-danger mt-0.5 shrink-0" />
            <div className="flex-1">
              <p className="text-xs text-danger">{error}</p>
              {(error.includes('expired') || error.includes('used') || error.includes('Invalid')) && (
                <div className="mt-3">
                  {resendSent ? (
                    <p className="text-2xs text-content-secondary">Reset link sent. Check your email.</p>
                  ) : (
                    <form onSubmit={handleResend} className="flex gap-2">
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
            </div>
          </motion.div>
        )}

        <Button type="submit" size="lg" className="w-full" disabled={loading || !formValid}>
          {loading ? 'Updating...' : 'Update password'}
          {!loading && <ArrowRight className="h-4 w-4" />}
        </Button>
      </form>

      <p className="text-center text-sm text-content-tertiary mt-6">
        <Link href="/login" className="text-accent hover:text-accent-muted transition-colors font-medium">
          Back to login
        </Link>
      </p>
    </>
  );
}
