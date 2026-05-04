'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { Github, ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AuthErrorAlert } from '../../_components/auth-error-alert';

interface LoginFormProps {
  githubEnabled: boolean;
}

export function LoginForm({ githubEnabled }: LoginFormProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [githubLoading, setGithubLoading] = useState(false);
  const [error, setError] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawCallbackUrl = searchParams.get('callbackUrl');
  const callbackUrl = rawCallbackUrl && rawCallbackUrl.startsWith('/') && !rawCallbackUrl.startsWith('//') ? rawCallbackUrl : '/dashboard';

  const authError = searchParams.get('error');
  useEffect(() => {
    if (authError === 'OAuthCallback') {
      setError('GitHub authentication failed. Try again or sign in with email.');
    } else if (authError === 'OAuthAccountNotLinked') {
      setError('This email is already registered with a different sign-in method. Try signing in with email instead.');
    } else if (authError) {
      setError('Authentication failed. Please try again.');
    }
  }, [authError]);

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
      const result = await signIn('credentials', {
        email,
        password,
        action: 'login',
        redirect: false,
      });

      if (result?.error) {
        if (result.error === 'github-only-account') {
          setError('This account uses GitHub to sign in.');
        } else {
          setError('Invalid email or password');
        }
      } else {
        router.push(callbackUrl);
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

  const handleGitHubLogin = async () => {
    setGithubLoading(true);
    signIn('github', { callbackUrl });
  };

  return (
    <>
      <div className="text-center mb-8">
        <h1 className="text-xl font-semibold text-content-primary tracking-tight">Welcome back</h1>
        <p className="text-sm text-content-tertiary mt-1">Sign in to your workspace</p>
      </div>

      {githubEnabled && (
        <>
          <button
            onClick={handleGitHubLogin}
            disabled={githubLoading || loading}
            className="w-full flex items-center justify-center gap-2.5 h-11 rounded-lg bg-[#24292f] text-white text-sm font-medium hover:bg-[#2d333b] active:scale-[0.98] transition-all duration-150 mb-6 disabled:opacity-60 disabled:pointer-events-none"
          >
            {githubLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Github className="h-4.5 w-4.5" />
            )}
            {githubLoading ? 'Redirecting...' : 'Continue with GitHub'}
          </button>

          <div className="flex items-center gap-3 mb-6" role="separator" aria-orientation="horizontal">
            <div className="h-px flex-1 bg-edge" />
            <span className="text-2xs text-content-tertiary uppercase tracking-wider">or</span>
            <div className="h-px flex-1 bg-edge" />
          </div>
        </>
      )}

      <form onSubmit={handleEmailLogin} className="space-y-4" aria-busy={loading}>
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
            className={`w-full h-11 px-3 rounded-lg bg-surface-secondary border text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 transition-all ${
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
          <div className="flex items-center justify-between">
            <label htmlFor="password-input" className="text-xs font-medium text-content-secondary">Password</label>
            <Link href="/forgot-password" className="text-2xs text-content-tertiary hover:text-accent transition-colors">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <input
              id="password-input"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              required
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
        </div>

        {error && (
          <AuthErrorAlert>
            <p className="text-xs text-danger">{error}</p>
            {error === 'This account uses GitHub to sign in.' && githubEnabled && (
              <button
                type="button"
                onClick={handleGitHubLogin}
                className="text-xs text-accent hover:underline mt-1 inline-block"
              >
                Continue with GitHub
              </button>
            )}
            {error === 'This account uses GitHub to sign in.' && !githubEnabled && (
              <p className="text-xs text-content-tertiary mt-1">
                GitHub login is not configured in this environment. Contact your admin.
              </p>
            )}
            {error === 'Invalid email or password' && (
              <div className="flex gap-3 mt-1">
                <Link href="/forgot-password" className="text-xs text-accent hover:underline">
                  Forgot password?
                </Link>
                {githubEnabled && (
                  <button
                    type="button"
                    onClick={handleGitHubLogin}
                    className="text-xs text-accent hover:underline"
                  >
                    Try GitHub login
                  </button>
                )}
              </div>
            )}
            {error.includes('Connection failed') && (
              <button type="button" onClick={() => setError('')} className="text-xs text-accent hover:underline mt-1 inline-block">
                Dismiss and retry
              </button>
            )}
          </AuthErrorAlert>
        )}

        <Button type="submit" size="lg" className="w-full" disabled={!formValid} loading={loading} rightIcon={<ArrowRight className="h-4 w-4" />}>
          Sign in
        </Button>
      </form>

      <p className="text-center text-sm text-content-tertiary mt-6">
        Don&apos;t have an account?{' '}
        <Link href="/signup" className="text-accent hover:text-accent-muted transition-colors font-medium">
          Sign up
        </Link>
      </p>
    </>
  );
}
