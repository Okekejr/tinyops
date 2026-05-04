'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { apiClient } from '@/lib/api-client';

type State =
  | { status: 'loading' }
  | { status: 'success'; deletesAt: string }
  | { status: 'expired' }
  | { status: 'invalid'; message: string };

export default function ConfirmDeletionPage() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token');
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    if (!token) {
      setState({ status: 'invalid', message: 'No confirmation token provided.' });
      return;
    }

    apiClient.confirmAccountDeletion(token)
      .then((result) => {
        const date = new Date(result.deletesAt).toLocaleDateString('en-US', {
          month: 'long', day: 'numeric', year: 'numeric',
        });
        setState({ status: 'success', deletesAt: date });
      })
      .catch((err) => {
        const message = err?.message ?? '';
        if (message.includes('expired')) {
          setState({ status: 'expired' });
        } else {
          setState({
            status: 'invalid',
            message: 'This link is not valid. It may have been used already, copied incorrectly, or belongs to a different account.',
          });
        }
      });
  }, [token]);

  return (
    <div className="min-h-screen bg-surface-primary flex items-center justify-center px-4">
      <div className="w-full max-w-md text-center">
        {state.status === 'loading' && (
          <div className="flex flex-col items-center gap-3">
            <Spinner />
            <p className="text-sm text-content-tertiary">Confirming your request...</p>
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
              <Button variant="primary" size="sm" onClick={() => window.location.href = '/settings?tab=danger'}>
                Go to Settings
              </Button>
              <Button variant="ghost" size="sm" onClick={() => window.location.href = '/api/auth/signout'}>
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
              <Button variant="primary" size="sm" onClick={() => window.location.href = '/settings?tab=danger'}>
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
            <Button variant="primary" size="sm" onClick={() => window.location.href = '/settings?tab=danger'}>
              Go to Settings
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
