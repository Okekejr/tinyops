'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusPulse } from '@/components/ui/status-pulse';
import { cn } from '@/lib/utils';

interface WaitingForDataStateProps {
  packName: string;
  expectedTimeline: string;
  settingsLink: string;
  manualTestAction?: () => Promise<{
    status: string;
    detail: string;
    suggestedAction?: string;
  }>;
}

type Step = { label: string; done: boolean };

export function WaitingForDataState({
  packName,
  expectedTimeline,
  settingsLink,
  manualTestAction,
}: WaitingForDataStateProps) {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ status: string; detail: string; suggestedAction?: string } | null>(null);
  const [cooldown, setCooldown] = useState(0);

  const steps: Step[] = [
    { label: 'Pack activated', done: true },
    { label: 'Integration connected', done: true },
    { label: 'Waiting for first check to run...', done: false },
    { label: 'Data processed and displayed', done: false },
  ];

  const handleTest = async () => {
    if (!manualTestAction || cooldown > 0) return;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await manualTestAction();
      setTestResult(result);
    } catch (e) {
      setTestResult({ status: 'failure', detail: 'Test failed. Check your integration settings.', suggestedAction: 'Verify your integration has the correct permissions.' });
    } finally {
      setTesting(false);
      setCooldown(30);
      const interval = setInterval(() => {
        setCooldown((c) => {
          if (c <= 1) { clearInterval(interval); return 0; }
          return c - 1;
        });
      }, 1000);
    }
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-[50vh] px-6">
      <div className="w-full max-w-md space-y-6 text-center">
        <StatusPulse status="active" size="md" />

        <div>
          <h2 className="text-lg font-semibold text-content-primary mb-1">
            Setting up {packName}
          </h2>
          <p className="text-sm text-content-tertiary">
            {expectedTimeline}
          </p>
        </div>

        {/* Progress checklist */}
        <div className="text-left space-y-2">
          {steps.map((step, i) => (
            <div key={i} className="flex items-center gap-2.5">
              {step.done ? (
                <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
              ) : (
                <Circle className="h-4 w-4 text-content-tertiary shrink-0" />
              )}
              <span className={cn('text-sm', step.done ? 'text-content-primary' : 'text-content-tertiary')}>
                {step.label}
              </span>
            </div>
          ))}
        </div>

        {/* Manual test */}
        {manualTestAction && (
          <div className="space-y-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleTest}
              disabled={testing || cooldown > 0}
              loading={testing}
            >
              {cooldown > 0 ? `Run again in ${cooldown}s` : 'Run a test check now'}
            </Button>

            {testResult && (
              <div className={cn(
                'rounded-lg border px-3 py-2 text-xs text-left',
                testResult.status === 'success'
                  ? 'border-success/20 bg-success/5 text-success'
                  : 'border-danger/20 bg-danger/5 text-danger',
              )}>
                <p>{testResult.detail}</p>
                {testResult.suggestedAction && (
                  <p className="mt-1 text-content-tertiary">{testResult.suggestedAction}</p>
                )}
                {testResult.status === 'failure' && (
                  <button
                    onClick={handleTest}
                    disabled={cooldown > 0}
                    className="mt-1 text-accent text-xs hover:underline"
                  >
                    Try again
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <Link href={settingsLink} className="text-xs text-accent hover:text-accent-muted transition-colors">
          Customize settings &rarr;
        </Link>
      </div>
    </div>
  );
}
