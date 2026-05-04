'use client';

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Loader2, CheckCircle2, AlertTriangle, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { LogoMark } from '@/components/brand/logo';

interface UndoInfo {
  orgName: string;
  fromUserName: string;
  toUserName: string;
  createdAt: string;
  expiresAt: string;
  status: string;
}

type UndoState =
  | { step: 'loading' }
  | { step: 'confirm'; info: UndoInfo }
  | { step: 'processing' }
  | { step: 'success'; orgName: string }
  | { step: 'error'; title: string; message: string }
  | { step: 'invalid' };

function TransferUndoContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const token = searchParams.get('token') ?? '';
  const [state, setState] = useState<UndoState>({ step: 'loading' });

  useEffect(() => {
    if (!token || token.length !== 64) {
      setState({ step: 'invalid' });
      return;
    }

    apiClient.getUndoInfo(token)
      .then((info) => {
        if (info.status === 'undone') {
          setState({ step: 'error', title: 'Already reversed', message: 'This transfer has already been reversed.' });
        } else if (new Date(info.expiresAt) < new Date()) {
          setState({ step: 'error', title: 'Link expired', message: 'This undo link has expired. The transfer was completed more than 24 hours ago. Contact the new owner to transfer back.' });
        } else {
          setState({ step: 'confirm', info });
        }
      })
      .catch(() => {
        setState({ step: 'invalid' });
      });
  }, [token]);

  async function handleUndo() {
    setState({ step: 'processing' });
    try {
      const result = await apiClient.undoTransfer(token);
      setState({ step: 'success', orgName: result.orgName });
      setTimeout(() => router.push('/settings?tab=danger'), 3000);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Something went wrong.';
      if (message.includes('CONFLICT') || message.includes('already')) {
        setState({ step: 'error', title: 'Already reversed', message: 'This transfer has already been reversed.' });
      } else if (message.includes('GONE') || message.includes('expired')) {
        setState({ step: 'error', title: 'Link expired', message: 'This undo link has expired. Contact the new owner to transfer back.' });
      } else {
        setState({ step: 'error', title: 'Something went wrong', message });
      }
    }
  }

  return (
    <div className="min-h-screen bg-bg-primary flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="flex justify-center mb-8">
          <LogoMark className="h-8 w-8" />
        </div>

        <div className="rounded-xl border border-edge bg-surface-secondary p-6">
          {state.step === 'loading' && (
            <div className="text-center py-4" aria-busy="true">
              <Loader2 className="h-6 w-6 animate-spin text-accent mx-auto mb-3" />
              <p className="text-sm text-content-secondary">Loading transfer details...</p>
            </div>
          )}

          {state.step === 'confirm' && (
            <div className="text-center">
              <ShieldAlert className="h-8 w-8 text-status-warning mx-auto mb-3" />
              <h1 className="text-sm font-semibold text-content-primary mb-2">Reverse Ownership Transfer</h1>
              <p className="text-xs text-content-tertiary mb-4">
                You transferred <span className="font-medium text-content-secondary">{state.info.orgName}</span> to{' '}
                <span className="font-medium text-content-secondary">{state.info.toUserName}</span>.
                Reversing will make you the owner again.
              </p>
              <div className="flex flex-col gap-2">
                <Button variant="danger" size="sm" onClick={handleUndo} className="w-full">
                  Reverse Transfer
                </Button>
                <p className="text-2xs text-content-tertiary">
                  Changed your mind? You can close this page.
                </p>
              </div>
            </div>
          )}

          {state.step === 'processing' && (
            <div className="text-center py-4" aria-busy="true">
              <Loader2 className="h-6 w-6 animate-spin text-accent mx-auto mb-3" />
              <p className="text-sm text-content-secondary">Reversing ownership transfer...</p>
              <span aria-live="assertive" className="sr-only">Transfer reversal in progress.</span>
            </div>
          )}

          {state.step === 'success' && (
            <div className="text-center">
              <CheckCircle2 className="h-8 w-8 text-status-success mx-auto mb-3" />
              <h1 className="text-sm font-semibold text-content-primary mb-2">Ownership restored</h1>
              <p className="text-xs text-content-tertiary mb-2">
                You are the owner of {state.orgName} again. Redirecting to settings...
              </p>
            </div>
          )}

          {state.step === 'error' && (
            <div className="text-center">
              <AlertTriangle className="h-8 w-8 text-status-warning mx-auto mb-3" />
              <h1 className="text-sm font-semibold text-content-primary mb-2">{state.title}</h1>
              <p className="text-xs text-content-tertiary mb-4">{state.message}</p>
              <Button variant="secondary" size="sm" onClick={() => router.push('/settings?tab=danger')}>
                Go to Settings
              </Button>
            </div>
          )}

          {state.step === 'invalid' && (
            <div className="text-center">
              <AlertTriangle className="h-8 w-8 text-status-warning mx-auto mb-3" />
              <h1 className="text-sm font-semibold text-content-primary mb-2">Invalid link</h1>
              <p className="text-xs text-content-tertiary mb-4">
                This link is invalid. It may have been copied incorrectly.
              </p>
              <Button variant="secondary" size="sm" onClick={() => router.push('/')}>
                Go to Dashboard
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function TransferUndoPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-bg-primary flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-accent" />
      </div>
    }>
      <TransferUndoContent />
    </Suspense>
  );
}
