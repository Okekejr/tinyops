'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion } from 'framer-motion';
import { Zap, Github, Mail, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="animate-pulse text-sm text-content-tertiary">Loading...</div>
      </div>
    }>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get('callbackUrl') ?? '/dashboard';

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const formValid = emailValid && password.length >= 1;

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailValid) {
      setError('Please enter a valid email address');
      return;
    }
    if (!password) {
      setError('Please enter your password');
      return;
    }
    setLoading(true);
    setError('');

    try {
      const { signIn } = await import('next-auth/react');
      const result = await signIn('credentials', {
        email,
        password,
        action: 'login',
        redirect: false,
      });

      if (result?.error) {
        setError('Invalid email or password');
      } else {
        router.push(callbackUrl);
      }
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleGitHubLogin = async () => {
    const { signIn } = await import('next-auth/react');
    signIn('github', { callbackUrl });
  };

  return (
    <div className="min-h-screen bg-surface-primary flex items-center justify-center px-6">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
        className="w-full max-w-sm"
      >
        <div className="flex justify-center mb-8">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent">
              <Zap className="h-4 w-4 text-surface-primary" />
            </div>
            <span className="text-lg font-semibold tracking-tight">TinyOps</span>
          </Link>
        </div>

        <div className="text-center mb-8">
          <h1 className="text-xl font-semibold text-content-primary tracking-tight">Welcome back</h1>
          <p className="text-sm text-content-tertiary mt-1">Log in to your account</p>
        </div>

        <button
          onClick={handleGitHubLogin}
          className="w-full flex items-center justify-center gap-2.5 h-10 rounded-lg bg-surface-secondary border border-edge text-sm font-medium text-content-primary hover:bg-surface-tertiary transition-colors mb-6"
        >
          <Github className="h-4 w-4" />
          Continue with GitHub
        </button>

        <div className="flex items-center gap-3 mb-6">
          <div className="h-px flex-1 bg-edge" />
          <span className="text-2xs text-content-tertiary uppercase tracking-wider">or</span>
          <div className="h-px flex-1 bg-edge" />
        </div>

        <form onSubmit={handleEmailLogin} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-content-secondary">Email</label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-content-tertiary" />
              <input
                type="email"
                value={email}
                onChange={(e) => { setEmail(e.target.value); setError(''); }}
                onBlur={() => setEmailTouched(true)}
                placeholder="you@example.com"
                required
                className={`w-full h-10 pl-10 pr-3 rounded-lg bg-surface-secondary border text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 transition-all ${
                  emailTouched && email.length > 0 && !emailValid
                    ? 'border-danger focus:ring-danger/30 focus:border-danger/40'
                    : 'border-edge focus:ring-accent/30 focus:border-accent/40'
                }`}
              />
            </div>
            {emailTouched && email.length > 0 && !emailValid && (
              <p className="text-2xs text-danger">Please enter a valid email address</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-content-secondary">Password</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                required
                className="w-full h-10 px-3 pr-10 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-content-tertiary hover:text-content-secondary transition-colors"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <motion.p
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-xs text-danger"
            >
              {error}
            </motion.p>
          )}

          <Button type="submit" size="lg" className="w-full" disabled={loading || !formValid}>
            {loading ? 'Signing in...' : 'Sign in'}
            {!loading && <ArrowRight className="h-4 w-4" />}
          </Button>
        </form>

        <p className="text-center text-sm text-content-tertiary mt-6">
          Don&apos;t have an account?{' '}
          <Link href="/signup" className="text-accent hover:text-accent-muted transition-colors font-medium">
            Sign up
          </Link>
        </p>
      </motion.div>
    </div>
  );
}
