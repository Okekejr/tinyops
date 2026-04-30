'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion } from 'framer-motion';
import { Github, ArrowRight, Eye, EyeOff, Check, AlertCircle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PASSWORD_MIN_LENGTH } from '@/lib/auth-constants';
import { cn } from '@/lib/utils';

export default function SignupPage() {
  return (
    <Suspense fallback={
      <div className="animate-pulse text-sm text-content-tertiary">Loading...</div>
    }>
      <SignupForm />
    </Suspense>
  );
}

function SignupForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [githubLoading, setGithubLoading] = useState(false);
  const [error, setError] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const planParam = searchParams.get('plan');

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const passwordChecks = [
    { label: '8+ characters', met: password.length >= PASSWORD_MIN_LENGTH },
    { label: 'Number', met: /\d/.test(password) },
    { label: 'Uppercase', met: /[A-Z]/.test(password) },
    { label: 'Special character', met: /[^A-Za-z0-9]/.test(password) },
  ];
  const formValid = emailValid && password.length >= PASSWORD_MIN_LENGTH;

  const handleEmailSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailValid) {
      setError('Please enter a valid email address');
      return;
    }
    if (password.length < PASSWORD_MIN_LENGTH) {
      setError(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
      return;
    }
    setLoading(true);
    setError('');

    try {
      if (planParam) {
        localStorage.setItem('tinyops_selected_plan', planParam);
      }
      const { signIn } = await import('next-auth/react');
      const result = await signIn('credentials', {
        email,
        password,
        action: 'signup',
        redirect: false,
      });

      if (result?.error) {
        setError(result.error === 'CredentialsSignin'
          ? 'This email may already be registered. Try logging in instead.'
          : result.error);
      } else {
        router.push('/onboarding');
      }
    } catch (err) {
      if (err instanceof TypeError && err.message.includes('fetch')) {
        setError('Connection failed. Check your network and try again.');
      } else {
        setError('Something went wrong. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGitHubSignup = async () => {
    setGithubLoading(true);
    if (planParam) {
      localStorage.setItem('tinyops_selected_plan', planParam);
    }
    const { signIn } = await import('next-auth/react');
    signIn('github', { callbackUrl: '/onboarding' });
  };

  return (
    <>
      <div className="text-center mb-8">
        <h1 className="text-xl font-semibold text-content-primary tracking-tight">Create your account</h1>
        <p className="text-sm text-content-tertiary mt-1">Set up your workspace in under a minute</p>
        {planParam && (
          <span className="inline-flex items-center mt-2 rounded-full bg-accent/10 border border-accent/20 px-2.5 py-0.5 text-2xs text-accent font-medium capitalize">
            {planParam} plan
          </span>
        )}
      </div>

      <button
        onClick={handleGitHubSignup}
        disabled={githubLoading || loading}
        className="w-full flex items-center justify-center gap-2.5 h-11 rounded-lg bg-[#24292f] text-white text-sm font-medium hover:bg-[#2d333b] active:scale-[0.98] transition-all duration-150 mb-2 disabled:opacity-60 disabled:pointer-events-none"
      >
        {githubLoading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Github className="h-4.5 w-4.5" />
        )}
        {githubLoading ? 'Redirecting...' : 'Continue with GitHub'}
      </button>

      <p className="text-2xs text-content-tertiary text-center mb-6">
        Read-only access. We never push code or modify your repos.
      </p>

      <div className="flex items-center gap-3 mb-6">
        <div className="h-px flex-1 bg-edge" />
        <span className="text-2xs text-content-tertiary uppercase tracking-wider">or</span>
        <div className="h-px flex-1 bg-edge" />
      </div>

      <form onSubmit={handleEmailSignup} className="space-y-4" aria-busy={loading}>
        <div className="space-y-1.5">
          <label htmlFor="email-input" className="text-xs font-medium text-content-secondary">Email</label>
          <input
            id="email-input"
            type="email"
            value={email}
            onChange={(e) => { setEmail(e.target.value); setError(''); }}
            onBlur={() => setEmailTouched(true)}
            placeholder="you@example.com"
            required
            className={`w-full h-10 px-3 rounded-lg bg-surface-secondary border text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 transition-all ${
              emailTouched && email.length > 0 && !emailValid
                ? 'border-danger focus:ring-danger/30 focus:border-danger/40'
                : 'border-edge focus:ring-accent/30 focus:border-accent/40'
            }`}
          />
          {emailTouched && email.length > 0 && !emailValid && (
            <p className="text-2xs text-danger" aria-live="polite">Please enter a valid email address</p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="password-input" className="text-xs font-medium text-content-secondary">Password</label>
          <div className="relative">
            <input
              id="password-input"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Create a password"
              required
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
              {error.includes('already registered') && (
                <Link href="/login" className="text-2xs text-accent hover:underline mt-1 inline-block">
                  Log in instead?
                </Link>
              )}
              {error.includes('Connection failed') && (
                <button type="button" onClick={() => setError('')} className="text-2xs text-accent hover:underline mt-1 inline-block">
                  Dismiss and retry
                </button>
              )}
            </div>
          </motion.div>
        )}

        <Button type="submit" size="lg" className="w-full" disabled={loading || !formValid}>
          {loading ? 'Creating account...' : 'Create account'}
          {!loading && <ArrowRight className="h-4 w-4" />}
        </Button>
      </form>

      <p className="text-xs text-content-tertiary text-center mt-4 leading-relaxed">
        By signing up, you agree to our{' '}
        <Link href="/terms" className="text-content-secondary hover:text-content-primary underline">Terms of Service</Link>
        {' '}and{' '}
        <Link href="/privacy" className="text-content-secondary hover:text-content-primary underline">Privacy Policy</Link>.
      </p>

      <p className="text-center text-sm text-content-tertiary mt-6">
        Already have an account?{' '}
        <Link href="/login" className="text-accent hover:text-accent-muted transition-colors font-medium">
          Log in
        </Link>
      </p>
    </>
  );
}
