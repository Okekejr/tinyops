'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Github } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [showHint, setShowHint] = useState(false);

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  useEffect(() => {
    if (!submitted) return;
    const timer = setTimeout(() => setShowHint(true), 15000);
    return () => clearTimeout(timer);
  }, [submitted]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailValid) return;
    setLoading(true);

    try {
      await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
    } catch {
      // Always show success to prevent email enumeration
    } finally {
      setLoading(false);
      setSubmitted(true);
    }
  };

  if (submitted) {
    return (
      <div className="text-center">
        <h1 className="text-xl font-semibold text-content-primary tracking-tight mb-2">Check your email</h1>
        <p className="text-sm text-content-tertiary mb-6">
          If an account exists for <span className="text-content-secondary">{email}</span>, we sent a reset link.
        </p>
        {showHint && (
          <p className="text-2xs text-content-tertiary mb-6">
            Didn&apos;t receive it? Make sure you&apos;re using the email you signed up with, or try{' '}
            <Link href="/login" className="text-accent hover:underline">signing in with GitHub</Link>.
          </p>
        )}
        <Link href="/login" className="text-sm text-accent hover:text-accent-muted transition-colors font-medium inline-flex items-center gap-1.5">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to login
        </Link>
      </div>
    );
  }

  return (
    <>
      <div className="text-center mb-8">
        <h1 className="text-xl font-semibold text-content-primary tracking-tight">Reset your password</h1>
        <p className="text-sm text-content-tertiary mt-1">Enter your email and we&apos;ll send a reset link</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="email-input" className="text-xs font-medium text-content-secondary">Email</label>
          <input
            id="email-input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            required
            autoFocus
            className="w-full h-10 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
          />
        </div>

        <Button type="submit" size="lg" className="w-full" disabled={loading || !emailValid}>
          {loading ? 'Sending...' : 'Send reset link'}
          {!loading && <ArrowRight className="h-4 w-4" />}
        </Button>
      </form>

      <p className="text-center text-sm text-content-tertiary mt-6">
        <Link href="/login" className="text-accent hover:text-accent-muted transition-colors font-medium inline-flex items-center gap-1.5">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to login
        </Link>
      </p>
    </>
  );
}
