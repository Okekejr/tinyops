'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { motion, AnimatePresence } from 'framer-motion';
import { Users, AlertTriangle, Clock, CheckCircle2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';

interface InvitePreview {
  orgName: string;
  plan: string;
  role: string;
  inviterEmail: string;
  memberCount: number;
}

type InviteState =
  | { step: 'loading' }
  | { step: 'login-needed' }
  | { step: 'preview'; info: InvitePreview }
  | { step: 'already-member'; orgName: string }
  | { step: 'accepting' }
  | { step: 'accepted' }
  | { step: 'declined' }
  | { step: 'error'; message: string };

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const { data: session, status: sessionStatus, update: updateSession } = useSession();

  const [state, setState] = useState<InviteState>({ step: 'loading' });
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    if (sessionStatus === 'loading') return;

    if (!session) {
      setState({ step: 'login-needed' });
      return;
    }

    apiClient.getInvitationPreview(token)
      .then((info) => {
        if (info.alreadyMember) {
          setState({ step: 'already-member', orgName: info.orgName });
        } else if (info.expired) {
          setState({ step: 'error', message: 'This invitation has expired. Ask the team admin to resend it.' });
        } else if (info.status !== 'pending') {
          setState({ step: 'error', message: 'This invitation has already been used.' });
        } else {
          setState({ step: 'preview', info });
        }
      })
      .catch((e: Error) => {
        setState({ step: 'error', message: e.message });
      });
  }, [session, sessionStatus, token]);

  const handleAccept = async () => {
    if (state.step !== 'preview') return;
    const orgName = state.info.orgName;
    setAccepting(true);
    setState({ step: 'accepting' });
    try {
      await apiClient.acceptInvitation(token);
      await apiClient.completeOnboarding().catch(() => { void 0; });
      await updateSession({ onboardingComplete: true });
      setState({ step: 'accepted' });
      toast.success(`Welcome to ${orgName}!`);
      setTimeout(() => router.push('/dashboard'), 2000);
    } catch (e: unknown) {
      setAccepting(false);
      setState({ step: 'error', message: e instanceof Error ? e.message : 'Failed to join team' });
    }
  };

  const handleDecline = () => {
    setState({ step: 'declined' });
  };

  return (
    <div className="min-h-screen bg-surface-primary flex items-center justify-center p-4">
      <AnimatePresence mode="wait">
        <motion.div
          key={state.step}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.2 }}
          className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-8 text-center"
        >
          {state.step === 'loading' && (
            <>
              <Loader2 className="h-8 w-8 text-accent animate-spin mx-auto mb-4" />
              <p className="text-sm text-content-secondary">Loading invitation...</p>
            </>
          )}

          {state.step === 'login-needed' && (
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
                  onClick={() => router.push(`/signup?callbackUrl=/invite/${token}`)}
                >
                  Create account
                </Button>
              </div>
            </>
          )}

          {state.step === 'preview' && (
            <>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent/10 mx-auto mb-4">
                <Users className="h-6 w-6 text-accent" />
              </div>
              <h1 className="text-lg font-semibold text-content-primary mb-2">
                Join {state.info.orgName}
              </h1>
              <div className="rounded-lg border border-edge bg-surface-primary p-3 mb-4 text-left space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-content-tertiary">Invited by</span>
                  <span className="text-content-secondary">{state.info.inviterEmail}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-content-tertiary">Your role</span>
                  <span className="text-content-secondary capitalize">{state.info.role}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-content-tertiary">Team size</span>
                  <span className="text-content-secondary">{state.info.memberCount} member{state.info.memberCount !== 1 ? 's' : ''}</span>
                </div>
              </div>
              <div className="space-y-2">
                <Button className="w-full" onClick={handleAccept} loading={accepting}>
                  Join team
                </Button>
                <Button variant="ghost" className="w-full" onClick={handleDecline}>
                  Decline
                </Button>
              </div>
            </>
          )}

          {state.step === 'accepting' && (
            <>
              <Loader2 className="h-8 w-8 text-accent animate-spin mx-auto mb-4" />
              <p className="text-sm text-content-secondary">Joining team...</p>
            </>
          )}

          {state.step === 'accepted' && (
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

          {state.step === 'declined' && (
            <>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-tertiary mx-auto mb-4">
                <Users className="h-6 w-6 text-content-tertiary" />
              </div>
              <h1 className="text-lg font-semibold text-content-primary mb-2">Invitation declined</h1>
              <p className="text-sm text-content-tertiary mb-4">
                You can always accept this invitation later if you change your mind.
              </p>
              <Button variant="secondary" className="w-full" onClick={() => router.push('/dashboard')}>
                Go to dashboard
              </Button>
            </>
          )}

          {state.step === 'already-member' && (
            <>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-success/10 mx-auto mb-4">
                <CheckCircle2 className="h-6 w-6 text-success" />
              </div>
              <h1 className="text-lg font-semibold text-content-primary mb-2">Already a member</h1>
              <p className="text-sm text-content-tertiary mb-4">
                You&apos;re already part of {state.orgName}.
              </p>
              <Button className="w-full" onClick={() => router.push('/dashboard')}>
                Go to dashboard
              </Button>
            </>
          )}

          {state.step === 'error' && (
            <>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10 mx-auto mb-4">
                {state.message.includes('expired') ? (
                  <Clock className="h-6 w-6 text-danger" />
                ) : (
                  <AlertTriangle className="h-6 w-6 text-danger" />
                )}
              </div>
              <h1 className="text-lg font-semibold text-content-primary mb-2">
                {state.message.includes('expired') ? 'Invitation expired' : 'Unable to accept invitation'}
              </h1>
              <p className="text-sm text-content-tertiary mb-6">{state.message}</p>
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
      </AnimatePresence>
    </div>
  );
}
