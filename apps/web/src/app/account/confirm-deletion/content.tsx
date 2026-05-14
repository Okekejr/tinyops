'use client';

import { useEffect, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';

type State =
  | { status: 'loading' }
  | { status: 'confirming'; token: string }
  | { status: 'submitting'; token: string }
  | { status: 'success'; deletesAt: string }
  | { status: 'expired' }
  | { status: 'invalid'; message: string };

export function ConfirmDeletionContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const shouldReduceMotion = useReducedMotion();
  const token = searchParams.get('token');
  const [state, setState] = useState<State>({ status: 'loading' });
  const [confirmText, setConfirmText] = useState('');

  useEffect(() => {
    if (!token) {
      setState({ status: 'invalid', message: 'No confirmation token provided.' });
      return;
    }
    setState({ status: 'confirming', token });
  }, [token]);

  const handleConfirmDeletion = async () => {
    if (state.status !== 'confirming') return;
    const { token: currentToken } = state;
    setState({ status: 'submitting', token: currentToken });
    try {
      const result = await apiClient.confirmAccountDeletion(currentToken);
      const date = new Date(result.deletesAt).toLocaleDateString('en-US', {
        month: 'long', day: 'numeric', year: 'numeric',
      });
      setState({ status: 'success', deletesAt: date });
    } catch (err) {
      const message = (err as Error)?.message ?? '';
      if (message.includes('expired')) {
        setState({ status: 'expired' });
      } else if (message.includes('already') || message.includes('not valid')) {
        setState({
          status: 'invalid',
          message: 'This link is not valid. It may have been used already, copied incorrectly, or belongs to a different account.',
        });
      } else {
        toast.error('Something went wrong. Please try again.');
        setState({ status: 'confirming', token: currentToken });
      }
    }
  };

  return (
    <div className="min-h-screen bg-surface-primary flex items-center justify-center px-4">
      <div className="w-full max-w-md text-center">
        <AnimatePresence mode="wait">
          <motion.div
            key={state.status}
            initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.2, ease: [0.4, 0, 0.2, 1] }}
          >
            {state.status === 'loading' && (
              <div className="flex flex-col items-center gap-3">
                <Spinner />
                <p className="text-sm text-content-tertiary">Loading...</p>
              </div>
            )}

            {state.status === 'confirming' && (
              <div className="flex flex-col items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-danger/10">
                  <AlertTriangle className="h-6 w-6 text-danger" />
                </div>
                <h1 className="text-lg font-semibold text-content-primary">Confirm account deletion</h1>
                <p className="text-sm text-content-tertiary">
                  This will permanently delete your account and all associated data after a 30-day grace period.
                </p>
                <div className="rounded-lg border border-edge bg-surface-secondary p-4 text-left w-full space-y-2">
                  <p className="text-xs text-content-secondary font-medium">What happens next:</p>
                  <ul className="text-xs text-content-tertiary space-y-1 list-disc list-inside">
                    <li>Your account enters a 30-day grace period</li>
                    <li>You can still sign in to cancel deletion</li>
                    <li>After 30 days, all data is permanently removed</li>
                  </ul>
                </div>
                <div className="w-full space-y-2">
                  <label className="text-xs font-medium text-content-secondary block text-left">
                    Type <span className="font-mono text-content-primary">delete my account</span> to confirm:
                  </label>
                  <input
                    type="text"
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder="delete my account"
                    className="w-full rounded-md border border-edge bg-bg-base px-3 py-2 text-sm text-content-primary placeholder:text-content-placeholder focus:outline-none focus:border-danger/50 focus:ring-1 focus:ring-danger/20"
                    autoComplete="off"
                    spellCheck={false}
                    autoFocus
                  />
                </div>
                <div className="flex gap-2 w-full">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="flex-1"
                    onClick={() => router.push('/settings?tab=danger')}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    className="flex-1"
                    disabled={confirmText.trim().toLowerCase() !== 'delete my account'}
                    onClick={handleConfirmDeletion}
                  >
                    Delete my account
                  </Button>
                </div>
                <p className="text-2xs text-content-tertiary text-center mt-3">
                  Changed your mind?{' '}
                  <button
                    onClick={() => router.push('/settings?tab=billing')}
                    className="text-accent hover:underline"
                  >
                    Downgrade to Free instead
                  </button>
                </p>
              </div>
            )}

            {state.status === 'submitting' && (
              <div className="flex flex-col items-center gap-3">
                <Spinner />
                <p className="text-sm text-content-tertiary">Confirming deletion...</p>
              </div>
            )}

            {state.status === 'success' && (
              <div className="flex flex-col items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/10">
                  <CheckCircle2 className="h-6 w-6 text-accent" />
                </div>
                <h1 className="text-lg font-semibold text-content-primary">Account deletion confirmed</h1>
                <p className="text-sm text-content-tertiary">
                  Your account will be permanently deleted on {state.deletesAt}.
                </p>
                <div className="rounded-lg border border-edge bg-surface-secondary p-4 text-left w-full">
                  <p className="text-xs text-content-tertiary">
                    You are now in a 30-day grace period. You can still sign in to view your data or cancel deletion, but you cannot create or modify anything.
                    If you change your mind, go to Settings &gt; Danger Zone and click &ldquo;Cancel Deletion&rdquo;.
                  </p>
                </div>
                <div className="flex gap-2 mt-2">
                  <Button variant="primary" size="sm" onClick={() => router.push('/settings?tab=danger')}>
                    Go to Settings
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => { window.location.href = '/api/auth/signout'; }}>
                    Sign out
                  </Button>
                </div>
              </div>
            )}

            {state.status === 'expired' && (
              <div className="flex flex-col items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-warning/10">
                  <Clock className="h-6 w-6 text-warning" />
                </div>
                <h1 className="text-lg font-semibold text-content-primary">Link expired</h1>
                <p className="text-sm text-content-tertiary">
                  This confirmation link has expired. You can start the account deletion process again from Settings.
                </p>
                <div className="flex gap-2 mt-2">
                  <Button variant="primary" size="sm" onClick={() => router.push('/settings?tab=danger')}>
                    Go to Settings
                  </Button>
                </div>
              </div>
            )}

            {state.status === 'invalid' && (
              <div className="flex flex-col items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-danger/10">
                  <AlertTriangle className="h-6 w-6 text-danger" />
                </div>
                <h1 className="text-lg font-semibold text-content-primary">Invalid link</h1>
                <p className="text-sm text-content-tertiary">{state.message}</p>
                <Button variant="primary" size="sm" onClick={() => router.push('/settings?tab=danger')}>
                  Go to Settings
                </Button>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
