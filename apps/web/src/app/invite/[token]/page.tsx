'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { motion } from 'framer-motion';
import { Users, AlertTriangle, Clock, CheckCircle2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();

  const [state, setState] = useState<'loading' | 'accepting' | 'accepted' | 'error' | 'login-needed'>('loading');
  const [error, setError] = useState('');

  useEffect(() => {
    if (sessionStatus === 'loading') return;

    if (!session) {
      setState('login-needed');
      return;
    }

    setState('accepting');
    apiClient
      .acceptInvitation(token)
      .then(() => {
        setState('accepted');
        setTimeout(() => router.push('/dashboard'), 2000);
      })
      .catch((e: Error) => {
        setState('error');
        setError(e.message);
      });
  }, [session, sessionStatus, token, router]);

  return (
    <div className="min-h-screen bg-surface-primary flex items-center justify-center p-4">
      <meta name="referrer" content="no-referrer" />
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-8 text-center"
      >
        {state === 'loading' && (
          <>
            <Loader2 className="h-8 w-8 text-accent animate-spin mx-auto mb-4" />
            <p className="text-sm text-content-secondary">Loading invitation...</p>
          </>
        )}

        {state === 'login-needed' && (
          <>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent/10 mx-auto mb-4">
              <Users className="h-6 w-6 text-accent" />
            </div>
            <h1 className="text-lg font-semibold text-content-primary mb-2">
              You&apos;ve been invited to TinyOps
            </h1>
            <p className="text-sm text-content-tertiary mb-6">
              Sign in or create an account to join the team.
            </p>
            <div className="space-y-2">
              <Button
                className="w-full"
                onClick={() => router.push(`/login?callbackUrl=/invite/${token}`)}
              >
                Sign in to accept
              </Button>
              <Button
                variant="secondary"
                className="w-full"
                onClick={() => router.push(`/login?callbackUrl=/invite/${token}`)}
              >
                Create account
              </Button>
            </div>
          </>
        )}

        {state === 'accepting' && (
          <>
            <Loader2 className="h-8 w-8 text-accent animate-spin mx-auto mb-4" />
            <p className="text-sm text-content-secondary">Accepting invitation...</p>
          </>
        )}

        {state === 'accepted' && (
          <>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-success/10 mx-auto mb-4">
              <CheckCircle2 className="h-6 w-6 text-success" />
            </div>
            <h1 className="text-lg font-semibold text-content-primary mb-2">
              Welcome to the team!
            </h1>
            <p className="text-sm text-content-tertiary mb-4">
              Redirecting to dashboard...
            </p>
          </>
        )}

        {state === 'error' && (
          <>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10 mx-auto mb-4">
              {error.includes('expired') ? (
                <Clock className="h-6 w-6 text-danger" />
              ) : (
                <AlertTriangle className="h-6 w-6 text-danger" />
              )}
            </div>
            <h1 className="text-lg font-semibold text-content-primary mb-2">
              {error.includes('expired') ? 'Invitation expired' : 'Unable to accept invitation'}
            </h1>
            <p className="text-sm text-content-tertiary mb-6">{error}</p>
            <Button
              variant="secondary"
              className="w-full"
              onClick={() => router.push('/dashboard')}
            >
              Go to dashboard
            </Button>
          </>
        )}
      </motion.div>
    </div>
  );
}
